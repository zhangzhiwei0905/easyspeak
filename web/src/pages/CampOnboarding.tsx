import { useEffect, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { ArrowRight, Pencil } from 'lucide-react'
import Navbar from '../components/Navbar'
import SpeakButton from '../components/SpeakButton'
import { ErrorState, LoadingDots } from '../components/States'
import CampUnavailable from '../components/camp/CampUnavailable'
import ListeningStep from '../components/camp/ListeningStep'
import SpeakStep from '../components/camp/SpeakStep'
import { ApiError } from '../lib/api'
import {
  campApi,
  getApiErrorCode,
  getApiErrorMessage,
  invalidateCampMe,
  trackCamp,
} from '../lib/camp'
import { backTo, getPreviousRouteEntry } from '../lib/navigation'
import { toast } from '../lib/toast'
import type { CampBaselineSummary, CampDayResponse } from '../types/api'

export default function CampOnboarding() {
  const { slug = 'travel' } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const [dayData, setDayData] = useState<CampDayResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [stepIdx, setStepIdx] = useState(0) // 0:goal 1:baseline_speak 2:baseline_listen 3:lifesavers+checkin 4:report
  const [destination, setDestination] = useState('')
  const [departWindow, setDepartWindow] = useState('')
  const [saving, setSaving] = useState(false)
  const [baselineResult, setBaselineResult] = useState<CampBaselineSummary | null>(null)

  const load = () => {
    setLoading(true)
    setError(null)
    setNotFound(false)
    campApi
      .getDay(0, slug)
      .then((res) => {
        if (res.enrollment.status === 'finished') {
          navigate(`/camp/${slug}/report`, { replace: true })
          return
        }
        setDayData(res)
        const destChoices = res.content.destinations ?? []
        const winChoices = res.content.depart_windows ?? []
        setDestination(res.enrollment.destination || destChoices[0]?.key || 'London')
        setDepartWindow(res.enrollment.depart_window || winChoices[1]?.key || winChoices[0]?.key || '1m')
        if (res.enrollment.baseline) {
          setBaselineResult(res.enrollment.baseline)
        }
        const done = new Set(res.progress.steps_done)
        if (!done.has('goal')) setStepIdx(0)
        else if (!done.has('baseline_speak')) setStepIdx(1)
        else if (!done.has('baseline_listen')) setStepIdx(2)
        else if (!done.has('lifesavers') || res.enrollment.status === 'onboarding') setStepIdx(3)
        else setStepIdx(4)
      })
      .catch((caught: unknown) => {
        if (caught instanceof ApiError && caught.status === 404) {
          const code = typeof caught.detail === 'object' && caught.detail ? (caught.detail as { code?: string }).code : null
          if (code === 'not_enrolled') {
            navigate(`/camp/${slug}`, { replace: true })
            return
          }
          setNotFound(true)
        } else if (caught instanceof ApiError && caught.status === 403 && getApiErrorCode(caught) === 'camp_finished') {
          navigate(`/camp/${slug}/report`, { replace: true })
          return
        } else {
          setError(getApiErrorMessage(caught, '加载开营信息失败'))
        }
      })
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug])

  useEffect(() => {
    if (dayData) {
      trackCamp('camp_onboarding_step', { camp: slug, camp_step: stepIdx })
    }
  }, [dayData, stepIdx, slug])

  const goBack = () => {
    const prev = getPreviousRouteEntry(location)
    if (dayData && dayData.enrollment.status !== 'onboarding') {
      backTo(navigate, location, prev?.pathname === '/' ? '/' : `/camp/${slug}/home`)
      return
    }
    backTo(navigate, location, prev?.pathname === '/practice/camp' ? '/practice/camp' : '/')
  }

  if (notFound) return <CampUnavailable title="Day0 · 开营准备" />
  if (loading) return <div className="camp-page"><Navbar title="Day0 · 开营" onBack={goBack} /><LoadingDots /></div>
  if (error || !dayData) return <div className="camp-page"><Navbar title="Day0 · 开营" onBack={goBack} /><ErrorState message={error || '加载失败'} onRetry={load} /></div>

  const { content, progress, camp } = dayData
  const destinations = content.destinations ?? []
  const departWindows = content.depart_windows ?? []
  const lifesavers = content.lifesavers ?? []
  const destLabelZh = destinations.find((d) => d.key === destination)?.label_zh || destination
  const departLabelZh = departWindows.find((d) => d.key === departWindow)?.label_zh || ''
  const hasStartedBaseline = progress.steps_done.includes('baseline_speak')

  const saveGoal = async () => {
    if (saving) return
    setSaving(true)
    try {
      await campApi.saveOnboarding({ destination, depart_window: departWindow }, slug)
      invalidateCampMe()
      const refreshed = await campApi.getDay(0, slug)
      setDayData(refreshed)
      const done = new Set(refreshed.progress.steps_done)
      if (!done.has('baseline_speak')) setStepIdx(1)
      else if (!done.has('baseline_listen')) setStepIdx(2)
      else if (!done.has('lifesavers') || refreshed.enrollment.status === 'onboarding') setStepIdx(3)
      else setStepIdx(4)
      if (hasStartedBaseline) toast('已更新目标设置')
    } catch (caught) {
      toast(getApiErrorMessage(caught, '保存目标失败'))
    } finally {
      setSaving(false)
    }
  }

  const finishOnboarding = async () => {
    if (saving) return
    setSaving(true)
    try {
      await campApi.submitStep(0, 'lifesavers', { viewed: lifesavers.map((l) => l.id) }, slug)
      const chk = await campApi.checkinDay(0, slug)
      invalidateCampMe()
      if (chk.baseline) setBaselineResult(chk.baseline)
      setStepIdx(4)
      toast('开营成功！Day1 已为你解锁')
    } catch (caught) {
      toast(getApiErrorMessage(caught, '开营完成失败，请重试'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="camp-page">
      <Navbar title={`Day0 · ${camp?.short_title || '开营'}与基线测评`} onBack={goBack} />

      <div className="camp-entry__segs" style={{ marginTop: 0 }} aria-label={`开营进度 ${Math.min(4, stepIdx + 1)}/4`}>
        {[0, 1, 2, 3].map((i) => (
          <div className="camp-seg" key={i}>
            <i style={{ width: i <= stepIdx ? '100%' : '0%' }} />
          </div>
        ))}
      </div>

      {stepIdx === 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div>
            <h2 style={{ margin: '0 0 4px', fontSize: 20 }}>{camp?.context_question_zh || '你要去哪里？'}</h2>
            <p className="hint" style={{ margin: 0, fontSize: 13 }}>
              {camp?.context_hint_zh || '后续例句和角色扮演会带入你的场景选择，更有代入感'}
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
              {destinations.map((d) => (
                <button
                  key={d.key}
                  type="button"
                  className={`camp-chip${destination === d.key ? ' is-active' : ''}`}
                  onClick={() => setDestination(d.key)}
                >
                  {d.label_zh}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 8 }}>{camp?.window_question_zh || '计划什么时候出发？'}</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {departWindows.map((w) => (
                <button
                  key={w.key}
                  type="button"
                  className={`camp-chip${departWindow === w.key ? ' is-active' : ''}`}
                  onClick={() => setDepartWindow(w.key)}
                >
                  {w.label_zh}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            className="camp-btn camp-btn--primary camp-btn--block"
            disabled={saving}
            onClick={() => void saveGoal()}
          >
            {saving ? '保存中…' : (hasStartedBaseline ? '保存修改并返回' : '下一步：基线口语测评')} <ArrowRight size={15} />
          </button>
        </div>
      )}

      {stepIdx === 1 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
            <span className="hint">{camp?.icon || '🛫'} {destLabelZh}{departLabelZh ? ` · ${departLabelZh}` : ''}</span>
            <button type="button" className="text-action" style={{ fontSize: 12 }} onClick={() => setStepIdx(0)}>
              <Pencil size={13} aria-hidden /> 修改目标
            </button>
          </div>
          <SpeakStep
            slug={slug}
            day={0}
            stepName="baseline_speak"
            items={content.baseline_speaking ?? []}
            initialAttempts={progress.attempts}
            onDone={() => setStepIdx(2)}
          />
        </div>
      )}

      {stepIdx === 2 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
            <span className="hint">{camp?.icon || '🛫'} {destLabelZh}{departLabelZh ? ` · ${departLabelZh}` : ''}</span>
            <button type="button" className="text-action" style={{ fontSize: 12 }} onClick={() => setStepIdx(0)}>
              <Pencil size={13} aria-hidden /> 修改目标
            </button>
          </div>
          <ListeningStep
            slug={slug}
            day={0}
            stepName="baseline_listen"
            items={content.baseline_listening ?? []}
            onDone={() => setStepIdx(3)}
          />
        </div>
      )}

      {stepIdx === 3 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <h2 style={{ margin: '0 0 4px', fontSize: 20 }}>先记下 6 句救命句</h2>
            <p className="hint" style={{ margin: 0, fontSize: 13 }}>全程反复出现，结营必考。听不懂或卡住时随时用</p>
          </div>
          {lifesavers.map((ls) => (
            <div key={ls.id} className="camp-card--flat row" style={{ gap: 10, alignItems: 'center' }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 14 }}>{ls.en}</div>
                <div className="hint" style={{ fontSize: 12 }}>{ls.zh} · {ls.when_zh}</div>
              </div>
              <SpeakButton text={ls.en} size={15} ariaLabel={`播放 ${ls.en}`} />
            </div>
          ))}

          <div className="camp-card" style={{ background: 'var(--tint-success)' }}>
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <div className="camp-eyebrow">MY {camp?.eyebrow_en || 'CAMP'} GOAL</div>
              <button
                type="button"
                className="text-action"
                aria-label="修改目标"
                style={{ fontSize: 12 }}
                onClick={() => setStepIdx(0)}
              >
                <Pencil size={13} aria-hidden /> 修改
              </button>
            </div>
            <div style={{ fontSize: 17, fontWeight: 800, marginTop: 4 }}>
              {camp?.icon || '🛫'} {destLabelZh}{departLabelZh ? ` · ${departLabelZh}` : ''}
            </div>
            <div style={{ fontSize: 12, marginTop: 4 }}>
              目标：独立搞定 7 天关键场景
            </div>
          </div>

          <button
            type="button"
            className="camp-btn camp-btn--primary camp-btn--block"
            disabled={saving}
            onClick={() => void finishOnboarding()}
          >
            {saving ? '开营中…' : '开营！查看起点报告'} <ArrowRight size={15} />
          </button>
        </div>
      )}

      {stepIdx === 4 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="camp-card" style={{ textAlign: 'center', background: 'var(--tint-warning)' }}>
            <div className="camp-eyebrow">你的 Day0 起点报告</div>
            <div style={{ fontSize: 44, fontWeight: 800, lineHeight: 1.1, marginTop: 8 }}>
              {baselineResult?.scenes_ready ?? 0}<span className="hint" style={{ fontSize: 20 }}>/7</span>
            </div>
            <div className="hint" style={{ fontSize: 13, marginTop: 4 }}>当前能独立完成的场景</div>
            <div style={{ marginTop: 12, fontSize: 13 }}>
              基线综合分：<strong>{baselineResult?.score ?? 0}</strong>（口语 {baselineResult?.speak_avg ?? 0} · 听力 {baselineResult?.listen_pct ?? 0}%）
            </div>
          </div>
          <div className="camp-card--flat" style={{ fontSize: 13 }}>
            7 天后结营时我们会用同一套标准对比你的进步。今天先进入 <strong>Day 1</strong> 开始打卡吧！
          </div>
          <button
            type="button"
            className="camp-btn camp-btn--primary camp-btn--block"
            onClick={() => navigate(`/camp/${slug}/home`, { replace: true })}
          >
            进入营地路线 <ArrowRight size={15} />
          </button>
        </div>
      )}
    </div>
  )
}

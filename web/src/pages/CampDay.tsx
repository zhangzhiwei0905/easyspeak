import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { X } from 'lucide-react'
import Navbar from '../components/Navbar'
import { ErrorState, LoadingDots } from '../components/States'
import CampUnavailable from '../components/camp/CampUnavailable'
import CheckinStep from '../components/camp/CheckinStep'
import ExpressionStep from '../components/camp/ExpressionStep'
import ListeningStep from '../components/camp/ListeningStep'
import ReviewStep from '../components/camp/ReviewStep'
import RoleplayStep from '../components/camp/RoleplayStep'
import SpeakStep from '../components/camp/SpeakStep'
import { ApiError } from '../lib/api'
import { campApi, getApiErrorCode, getApiErrorMessage, prefetchCampText, prepareCampAudio, trackCamp } from '../lib/camp'
import { backTo } from '../lib/navigation'
import type { CampDayResponse } from '../types/api'

const STEP_META: Record<string, { label: string; minutes: number }> = {
  review: { label: '复习昨日', minutes: 2 },
  weak_review: { label: '弱项复习', minutes: 5 },
  learn: { label: '学新表达', minutes: 5 },
  listen: { label: '听力辨认', minutes: 3 },
  speak: { label: '开口翻译', minutes: 3 },
  roleplay: { label: 'AI 角色扮演', minutes: 3 },
  final: { label: '全程模拟', minutes: 15 },
  checkin: { label: '打卡输出', minutes: 1 },
}

export default function CampDay() {
  const { slug = 'travel', day: dayParam = '1' } = useParams()
  const dayNum = Number(dayParam)
  const navigate = useNavigate()
  const location = useLocation()
  const exitDay = () => backTo(navigate, location, `/camp/${slug}/home`)
  const [data, setData] = useState<CampDayResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [lockedMsg, setLockedMsg] = useState<string | null>(null)
  const [finishedLocked, setFinishedLocked] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [stepIdx, setStepIdx] = useState(0)
  const [doneSet, setDoneSet] = useState<Set<string>>(() => new Set())
  const completedRef = useRef(false)
  const activeStepRef = useRef<string>('')
  const scrollRef = useRef<HTMLDivElement | null>(null)

  const stepOrder = dayNum === 7
    ? ['weak_review', 'final', 'checkin']
    : ['review', 'learn', 'listen', 'speak', 'roleplay', 'checkin']

  const load = useCallback(() => {
    if (!Number.isInteger(dayNum) || dayNum < 0 || dayNum > 7) {
      setNotFound(true)
      setLoading(false)
      return
    }
    if (dayNum === 0) {
      navigate(`/camp/${slug}/start`, { replace: true })
      return
    }
    setLoading(true)
    setError(null)
    setNotFound(false)
    setLockedMsg(null)
    setFinishedLocked(false)
    campApi
      .getDay(dayNum, slug)
      .then((res) => {
        if (res.enrollment.status === 'finished') {
          setFinishedLocked(true)
          setLockedMsg('本训练营已结营，无法重新学习')
          return
        }
        setData(res)
        const done = new Set(res.progress.steps_done)
        setDoneSet(done)
        completedRef.current = Boolean(res.progress.completed_at)
        if (dayNum === 7 && res.retake_allowed) {
          setStepIdx(1)
        } else {
          const firstPending = stepOrder.findIndex((s) => !done.has(s))
          setStepIdx(firstPending >= 0 ? firstPending : 0)
        }
        trackCamp('camp_day_opened', { camp: slug, day: dayNum })
      })
      .catch((caught: unknown) => {
        if (caught instanceof ApiError && caught.status === 404) {
          const code = getApiErrorCode(caught)
          if (code === 'not_enrolled') {
            navigate(`/camp/${slug}`, { replace: true })
            return
          }
          setNotFound(true)
        } else if (caught instanceof ApiError && caught.status === 403) {
          if (getApiErrorCode(caught) === 'camp_finished') {
            setFinishedLocked(true)
            setLockedMsg(getApiErrorMessage(caught, '本训练营已结营，无法重新学习'))
          } else {
            setLockedMsg(getApiErrorMessage(caught, '该天课程尚未解锁'))
          }
        } else {
          setError(getApiErrorMessage(caught, '加载课程失败'))
        }
      })
      .finally(() => setLoading(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dayNum, slug])

  useEffect(() => {
    load()
  }, [load])

  const activeStep = stepOrder[stepIdx] ?? stepOrder[0]

  useEffect(() => {
    activeStepRef.current = activeStep
    if (data && activeStep) {
      trackCamp('camp_step_entered', { camp: slug, day: dayNum, camp_step: activeStep })
      if (activeStep === 'review') {
        const firstExpr = data.content.expressions?.[0]
        if (firstExpr?.en) {
          const initialPlain = firstExpr.en.replace(/\[\[([^\]]+)\]\]/g, (_, tok) => firstExpr.slot?.token || tok)
          prefetchCampText(initialPlain)
        }
      } else if (activeStep === 'learn') {
        const firstListen = data.content.listening?.[0]?.audio_en
        if (firstListen) prefetchCampText(firstListen)
      }
    }
  }, [activeStep, data, dayNum, slug])

  useEffect(() => {
    scrollRef.current?.scrollTo(0, 0)
    window.scrollTo(0, 0)
  }, [stepIdx, dayNum, slug])

  useEffect(() => () => {
    if (data && !completedRef.current) {
      trackCamp('camp_lesson_exited', { camp: slug, day: dayNum, camp_step: activeStepRef.current })
    }
  }, [data, dayNum, slug])

  if (notFound) {
    return (
      <div className="camp-shell camp-shell--padded">
        <div className="camp-scroll" data-scroll-root="true">
          <CampUnavailable title={`Day ${dayNum}`} />
        </div>
      </div>
    )
  }
  if (loading) {
    return (
      <div className="camp-shell camp-shell--padded">
        <div className="camp-scroll" data-scroll-root="true">
          <div className="camp-page camp-page--in-shell">
            <Navbar title={`Day ${dayNum}`} onBack={exitDay} />
            <LoadingDots />
          </div>
        </div>
      </div>
    )
  }
  if (lockedMsg) {
    if (finishedLocked) {
      return (
        <div className="camp-shell camp-shell--padded">
          <div className="camp-scroll" data-scroll-root="true">
            <div className="camp-page camp-page--in-shell">
              <Navbar title={`Day ${dayNum}`} onBack={() => navigate('/practice/camp', { replace: true })} />
              <div className="camp-card" style={{ textAlign: 'center', padding: 28, marginTop: 20 }}>
                <div style={{ fontSize: 32, marginBottom: 8 }} aria-hidden>🏅</div>
                <h2 style={{ margin: '0 0 6px', fontSize: 18 }}>本训练营已结营</h2>
                <p className="hint" style={{ fontSize: 13, margin: '0 0 16px' }}>
                  结营后无法重新学习课程，你可以随时查看成绩单与随身句卡复习核心表达。
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <button
                    type="button"
                    className="camp-btn camp-btn--primary camp-btn--block"
                    onClick={() => navigate(`/camp/${slug}/report`, { replace: true })}
                  >
                    查看成绩单
                  </button>
                  <button
                    type="button"
                    className="camp-btn camp-btn--ghost camp-btn--block"
                    onClick={() => navigate(`/camp/${slug}/phrasebook`, { replace: true })}
                  >
                    随身句卡
                  </button>
                  <button
                    type="button"
                    className="camp-btn camp-btn--ghost camp-btn--block"
                    onClick={() => navigate('/practice/camp', { replace: true })}
                  >
                    返回训练营
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )
    }
    return (
      <div className="camp-shell camp-shell--padded">
        <div className="camp-scroll" data-scroll-root="true">
          <div className="camp-page camp-page--in-shell">
            <Navbar title={`Day ${dayNum}`} onBack={exitDay} />
            <div className="camp-card" style={{ textAlign: 'center', padding: 28, marginTop: 20 }}>
              <div style={{ fontSize: 32, marginBottom: 8 }} aria-hidden>🔒</div>
              <h2 style={{ margin: '0 0 6px', fontSize: 18 }}>{lockedMsg}</h2>
              <p className="hint" style={{ fontSize: 13, margin: '0 0 16px' }}>按开营日期每日自动解锁一课</p>
              <button type="button" className="camp-btn camp-btn--primary" onClick={exitDay}>
                回到营地
              </button>
            </div>
          </div>
        </div>
      </div>
    )
  }
  if (error || !data) {
    return (
      <div className="camp-shell camp-shell--padded">
        <div className="camp-scroll" data-scroll-root="true">
          <div className="camp-page camp-page--in-shell">
            <Navbar title={`Day ${dayNum}`} onBack={exitDay} />
            <ErrorState message={error || '加载失败'} onRetry={load} />
          </div>
        </div>
      </div>
    )
  }

  const { content, progress, enrollment, camp } = data
  const meta = STEP_META[activeStep] ?? { label: activeStep, minutes: 3 }
  const destLabel = camp?.destinations?.find((d) => d.key === enrollment.destination)?.label_zh
    || enrollment.destination
    || undefined

  const advanceAfterStep = (completedStep: string) => {
    trackCamp('camp_step_completed', { camp: slug, day: dayNum, camp_step: completedStep })
    setDoneSet((prev) => new Set(prev).add(completedStep))
    if (stepIdx + 1 < stepOrder.length) {
      setStepIdx(stepIdx + 1)
      scrollRef.current?.scrollTo(0, 0)
      window.scrollTo(0, 0)
    }
  }

  const isRoleplayStep = activeStep === 'roleplay' || activeStep === 'final'

  return (
    <div className={`camp-shell camp-shell--padded${isRoleplayStep ? ' camp-shell--roleplay' : ''}`}>
      <header className="camp-day-head">
        <div className="camp-day-head__inner">
          <div className="row" style={{ alignItems: 'center', gap: 10, marginBottom: 8 }}>
            <button
              type="button"
              className="icon-button"
              aria-label="退出今日学习"
              onClick={exitDay}
            >
              <X size={18} />
            </button>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 800, fontSize: 14, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                Day {dayNum} · {content.title}
              </div>
              <div className="hint" style={{ fontSize: 11 }}>{meta.label} · 约 {meta.minutes} 分钟</div>
            </div>
            <span className="hint" style={{ fontSize: 12, fontWeight: 700 }}>
              {stepIdx + 1}/{stepOrder.length}
            </span>
          </div>

          <div className="camp-entry__segs" style={{ marginTop: 0 }}>
            {stepOrder.map((key, idx) => {
              const isDone = doneSet.has(key)
              const isCurrent = idx === stepIdx
              const canClick = isDone || idx <= stepIdx
              return (
                <button
                  key={key}
                  type="button"
                  className="camp-seg"
                  aria-label={STEP_META[key]?.label || key}
                  disabled={!canClick}
                  onClick={() => {
                    if (canClick) {
                      prepareCampAudio()
                      setStepIdx(idx)
                    }
                  }}
                >
                  <i style={{ width: isDone ? '100%' : isCurrent ? '40%' : '0%' }} />
                </button>
              )
            })}
          </div>
        </div>
      </header>

      {isRoleplayStep ? (
        <div className="camp-roleplay-stage">
          {activeStep === 'roleplay' && (
            <RoleplayStep
              slug={slug}
              day={dayNum}
              onDone={() => advanceAfterStep('roleplay')}
            />
          )}

          {activeStep === 'final' && (
            <RoleplayStep
              slug={slug}
              day={dayNum}
              immersiveMode
              onDone={() => advanceAfterStep('final')}
            />
          )}
        </div>
      ) : (
        <div className="camp-scroll" ref={scrollRef} data-scroll-root="true">
          <div className="camp-page camp-page--in-shell">
            <div className="camp-card--flat" style={{ fontSize: 12 }}>
              <strong>今日成果：</strong>{content.can_do}
            </div>

            {content.culture_tip_zh && (
              <div className="camp-culture-tip" role="note">
                <strong>🌍 跨文化提示：</strong>{content.culture_tip_zh}
              </div>
            )}

            {activeStep === 'review' && (
              <ReviewStep
                slug={slug}
                day={dayNum}
                stepName="review"
                items={content.review_items ?? []}
                onDone={() => advanceAfterStep('review')}
              />
            )}

            {activeStep === 'weak_review' && (
              <ReviewStep
                slug={slug}
                day={dayNum}
                stepName="weak_review"
                items={content.review_items ?? []}
                onDone={() => advanceAfterStep('weak_review')}
              />
            )}

            {activeStep === 'learn' && (
              <ExpressionStep
                slug={slug}
                day={dayNum}
                expressions={content.expressions ?? []}
                nextListeningAudioEn={content.listening?.[0]?.audio_en}
                onDone={() => advanceAfterStep('learn')}
              />
            )}

            {activeStep === 'listen' && (
              <ListeningStep
                slug={slug}
                day={dayNum}
                stepName="listen"
                items={content.listening ?? []}
                onDone={() => advanceAfterStep('listen')}
              />
            )}

            {activeStep === 'speak' && (
              <SpeakStep
                slug={slug}
                day={dayNum}
                stepName="speak"
                items={content.speaking ?? []}
                initialAttempts={progress.attempts}
                onDone={() => advanceAfterStep('speak')}
              />
            )}

            {activeStep === 'checkin' && (
              <CheckinStep
                slug={slug}
                day={dayNum}
                dayTitle={content.title}
                dayIcon={content.icon}
                canDo={content.can_do}
                expressions={content.expressions ?? []}
                destination={enrollment.destination}
                destinationLabel={destLabel}
                campTitle={camp?.title}
                eyebrowEn={camp?.eyebrow_en}
                contextLabel={camp?.context_label_zh}
                promptZh={content.checkin_task?.prompt_zh || '提交今日打卡'}
                suggested={content.checkin_task?.suggested ?? []}
                onDone={() => {
                  completedRef.current = true
                  trackCamp('camp_step_completed', { camp: slug, day: dayNum, camp_step: 'checkin' })
                  navigate(dayNum === 7 ? `/camp/${slug}/report` : `/camp/${slug}/home`, { replace: true })
                }}
              />
            )}
          </div>
        </div>
      )}
    </div>
  )
}

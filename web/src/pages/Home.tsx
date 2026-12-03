import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, CalendarDays, ChevronLeft, ChevronRight, CircleCheck, Clock } from 'lucide-react'
import { api } from '../lib/api'
import { onAuthProfileChange, saveDifficultyPreference } from '../lib/auth'
import { DIFFICULTY_OPTIONS, difficultyMeta, type DifficultyTier } from '../lib/difficulty'
import { toast } from '../lib/toast'
import { useApi } from '../hooks/useApi'
import type { CheckInStatus, TodayResponse } from '../types/api'
import { formatDateCn, isToday, parseDate, toDateStr, todayStr } from '../lib/format'
import { minutesText } from '../lib/quota'
import { LoadingDots, ErrorState, EmptyState } from '../components/States'
import PhraseCard from '../components/PhraseCard'
import WordRow from '../components/WordRow'

import { resolveLearnEntry } from '../lib/learningPersistence'
import ThemeCover from '../components/ThemeCover'
import DailyReleaseNotice from '../components/DailyReleaseNotice'
import WeeklyCheckIn from '../components/WeeklyCheckIn'

export default function Home() {
  const navigate = useNavigate()
  const [date, setDate] = useState(todayStr)
  const [difficultyPref, setDifficultyPref] = useState<DifficultyTier>('intermediate')
  const [switchingTier, setSwitchingTier] = useState(false)
  const refreshedRelease = useRef<string | null>(null)
  const today = todayStr()

  useEffect(() => onAuthProfileChange((p) => {
    setDifficultyPref(p.difficultyPreference)
  }), [])

  const { data, loading, error, refresh } = useApi<TodayResponse>(
    () =>
      isToday(date)
        ? api.get<TodayResponse>('/daily/today')
        : api.get<TodayResponse>(`/daily/date/${date}`),
    [date, difficultyPref],
  )

  const switchTier = async (tier: DifficultyTier) => {
    if (switchingTier || tier === difficultyPref) return
    setSwitchingTier(true)
    try {
      await saveDifficultyPreference(tier)
      const meta = difficultyMeta(tier)
      toast(`已切换到${meta.label}（${meta.cefr}）内容`)
    } catch (err) {
      toast(err instanceof Error ? err.message : '切换难度失败，请重试')
    } finally {
      setSwitchingTier(false)
    }
  }
  const checkin = useApi<CheckInStatus>(() => api.get('/checkin/me'), [])

  const shiftDate = (delta: number) => {
    const d = parseDate(date)
    d.setDate(d.getDate() + delta)
    const next = toDateStr(d)
    if (delta > 0 && next > todayStr()) return
    setDate(next)
  }

  const { date: dateCn, weekday } = formatDateCn(date)
  const content = data?.content
  const isTodayView = isToday(date)
  const locked = isTodayView && data?.availability === 'before_release'
  useEffect(() => {
    if (!locked || !data?.release_at) return
    const releaseAt = Date.parse(data.release_at)
    if (!Number.isFinite(releaseAt)) return
    const releaseKey = data.release_at
    const delay = releaseAt - Date.now()
    const refreshBoundary = () => {
      if (refreshedRelease.current === releaseKey) return
      refreshedRelease.current = releaseKey
      refresh()
    }
    // Refresh once at the boundary, or when returning from a backgrounded tab.
    const timer = window.setTimeout(
      refreshBoundary, Math.max(0, Math.min(delay + 100, 2_147_483_647)),
    )
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() >= releaseAt) refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [locked, data?.release_at, refresh])
  const p = data?.progress
  const phraseProgress = p?.phrases_total ? (p.phrases_learned / p.phrases_total) * 100 : 0
  const wordProgress = p?.words_total ? (p.words_learned / p.words_total) * 100 : 0
  // 入口进度与首页/详情页共用（learningPersistence.resolveLearnEntry）：
  // 未完草稿优先续学；短语已完成（服务器进度或本地已保存记录）则进单词
  const entry = content
    ? resolveLearnEntry(content.id, content.phrases.length, p)
    : null
  const hasActiveSession = !!entry && (entry.resumable || entry.pendingSave)
  const allLearned = !!entry?.allDone
  const nextLearnType = entry?.type ?? 'phrase'
  const nextReview = !hasActiveSession && allLearned && (data?.review.due_count ?? 0) > 0
  const progressTotal = (p?.phrases_total ?? 0) + (p?.words_total ?? 0)
  const completed = (p?.phrases_learned ?? 0) + (p?.words_learned ?? 0)
  const hasLearningProgress = completed > 0 || !!entry?.phraseDone || !!entry?.wordDone
  const primaryLabel = entry?.pendingSave ? '保存学习结果' : entry?.resumable ? '继续上次学习' : nextReview ? '开始复习' : allLearned ? '再练一遍' : hasLearningProgress ? '继续学习' : '开始学习'
  // 今日打卡完成：主区换成完成卡，不再展示数字进度
  const todayDone = isTodayView && !hasActiveSession
    && (allLearned || (progressTotal > 0 && completed >= progressTotal))
  // 签到按上海 09:00 业务日计算；周条以 checkin.today 为今天，
  // 首页日期仍按自然日切到新一天，但周条内部不能标错格。
  const checkinStatus = isTodayView ? checkin.data : null
  const hasProgressPanel = !!(isTodayView && p && (p.phrases_total > 0 || p.words_total > 0))
  const hasReviewPanel = !!(isTodayView && data && data.review.due_count > 0)
  const hasTomorrowPanel = !!(isTodayView && data?.tomorrow)
  const hasRailPanels = hasProgressPanel || hasReviewPanel || hasTomorrowPanel
  const hasRail = !!(checkinStatus || hasRailPanels)

  return (
    <div className="page home-page">
      <header className="home-topbar">
        <div>
          <div className="eyebrow">EasySpeak / DAILY PRACTICE</div>
          <h1>今日学习</h1>
        </div>
        <div className="datebar">
          <button className="datebar__nav" aria-label="前一天" onClick={() => shiftDate(-1)}>
            <ChevronLeft size={17} />
          </button>
          <span className="datebar__date" aria-label="当前日期">
            <CalendarDays size={15} />
            {dateCn} {weekday}
          </span>
          <button
            className="datebar__nav"
            aria-label="后一天"
            disabled={date >= today}
            onClick={() => shiftDate(1)}
          >
            <ChevronRight size={17} />
          </button>
        </div>
      </header>

      <div className="home-kicker">
        <span>{isTodayView ? '今日学习' : '历史内容'}</span>
        <span className="mono">{date}</span>
      </div>

      {loading && <LoadingDots />}

      {error && error !== '__AUTH__' && <ErrorState message={error} onRetry={refresh} />}

      {!loading && !error && !content && checkinStatus && (
        <div className="home-weekly-standalone">
          <WeeklyCheckIn status={checkinStatus} />
        </div>
      )}

      {!loading && !error && locked && (
        <DailyReleaseNotice releaseAt={data?.release_at} />
      )}

      {!loading && !error && !content && !locked && (
        <EmptyState
          title={isTodayView ? '今日内容尚未准备好' : '暂无内容'}
          desc={isTodayView ? '内容开放时间已到，但当前还没有可学习的内容，请稍后再来。' : `${dateCn} ${weekday} 暂无推送内容，内容每天更新`}
        />
      )}

      {!loading && !error && content && (
        <div className="home-layout">
          <div className="home-main">
            <section className="push-card anim-in stagger-in" key={content.id}>
              <ThemeCover className="theme-cover" theme={content.theme_zh} category={content.category} imageUrl={content.image_url} />
              <div className="push-card__tier-bar">
                <div className="push-card__eyebrow">DAILY THEME · {content.category_zh || '日常表达'}</div>
                <div className="push-card__tier-actions">
                  {(() => {
                    const meta = difficultyMeta(content.difficulty ?? data?.difficulty, content.cefr_level ?? data?.cefr_level)
                    return <span className={meta.pillClass}>{meta.badgeText}</span>
                  })()}
                  <div className="push-card__tier-switch" role="group" aria-label="切换推送难度">
                    {DIFFICULTY_OPTIONS.map((opt) => (
                      <button
                        key={opt.tier}
                        type="button"
                        disabled={switchingTier}
                        aria-pressed={difficultyPref === opt.tier}
                        className={`push-card__tier-btn${difficultyPref === opt.tier ? ' is-active' : ''}`}
                        onClick={() => void switchTier(opt.tier)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              {data?.fallback_from_difficulty && (
                <div className="push-card__fallback" role="note">
                  历史课程暂无{difficultyMeta(data.fallback_from_difficulty).label}版本，已为你展示中级（B1–B2）内容
                </div>
              )}
              <div className="push-card__zh">{content.theme_zh}</div>
              <div className="push-card__en">{content.theme_en}</div>
              {content.introduction && <div className="push-card__intro">{content.introduction}</div>}
              {!todayDone && (
                <div className="push-card__stats">
                  {content.phrases.length} 个短语 · {content.words.length} 个单词
                </div>
              )}
              {isTodayView && p && progressTotal > 0 && !todayDone && (
                <div className="mobile-lesson-progress">
                  <div><span>今日进度</span><span className="num">{completed}/{progressTotal}</span></div>
                  <div className="track"><div className="fill" style={{ width: `${Math.min(100, completed / progressTotal * 100)}%` }} /></div>
                </div>
              )}
              {todayDone && (
                <div className="daily-done">
                  <span className="daily-done__check pop-in">
                    <CircleCheck size={30} strokeWidth={1.8} />
                  </span>
                  <div className="daily-done__copy rise" style={{ animationDelay: '0.12s' }}>
                    <div className="daily-done__title">今日打卡完成</div>
                    <div className="daily-done__sub">
                      {checkinStatus?.checked_in && checkinStatus.reward_seconds > 0
                        ? `签到奖励 +${minutesText(checkinStatus.reward_seconds)} 分钟已到账`
                        : data?.tomorrow?.theme_zh ? `保持节奏，明天「${data.tomorrow.theme_zh}」见` : '保持节奏，明天继续'}
                    </div>
                  </div>
                </div>
              )}
              {todayDone && checkinStatus?.checked_in && (
                <div className="daily-reward">
                  <Clock size={15} aria-hidden />
                  <span>本轮第 {checkinStatus.streak_day}/{checkinStatus.reward_days} 天</span>
                  <span className="daily-reward__next">明天 +{minutesText(checkinStatus.next_reward_seconds)} 分钟</span>
                  {__CONVERSATION_ENABLED__ && (
                    <button className="daily-reward__link" type="button" onClick={() => navigate('/conversation')}>
                      去对话<ArrowRight size={13} aria-hidden />
                    </button>
                  )}
                </div>
              )}
              {isTodayView && !todayDone && (
                <div className="push-card__btns">
                  <button
                    className="push-card__btn"
                    onClick={() => navigate(nextReview ? '/practice/review' : `/learn/${content.id}/${nextLearnType}`)}
                    disabled={!nextReview && (nextLearnType === 'phrase' ? content.phrases.length === 0 : content.words.length === 0)}
                  >
                    {primaryLabel}
                    <ArrowRight size={15} />
                  </button>
                  <button
                    className="push-card__btn push-card__btn--ghost"
                    onClick={() => navigate(`/detail/${content.id}`)}
                  >
                    查看主题
                  </button>
                </div>
              )}
              {todayDone && (
                <div className="push-card__btns">
                  {(data?.review.due_count ?? 0) > 0 && (
                    <button className="push-card__btn" onClick={() => navigate('/practice/review')}>
                      去复习
                      <ArrowRight size={15} />
                    </button>
                  )}
                  <button
                    className="push-card__btn push-card__btn--ghost"
                    onClick={() => navigate(`/learn/${content.id}/${nextLearnType}?practice=1`)}
                  >
                    再练一遍
                  </button>
                  <button
                    className="push-card__btn push-card__btn--ghost"
                    onClick={() => navigate(`/detail/${content.id}`)}
                  >
                    查看主题
                  </button>
                </div>
              )}
              {!isTodayView && (
                <button className="push-card__more" onClick={() => navigate(`/detail/${content.id}`)}>
                  查看主题内容 <ArrowRight size={13} />
                </button>
              )}
            </section>

            <section className="home-content-section">
              <div className="section-heading">
                <div>
                  <div className="eyebrow">A SMALL PREVIEW</div>
                  <h2>今天会用到的表达</h2>
                </div>
                <button className="text-action" onClick={() => navigate(`/detail/${content.id}`)}>
                  查看全部 <ArrowRight size={14} />
                </button>
              </div>
              <div className="preview-grid">
                {content.phrases.slice(0, 2).map((ph) => (
                  <PhraseCard key={ph.id} phrase={ph} />
                ))}
                {content.words.length > 0 && (
                  <div className="word-list-card grid-words preview-words">
                    {content.words.slice(0, 4).map((w) => (
                      <WordRow key={w.id} word={w} />
                    ))}
                  </div>
                )}
              </div>
            </section>
          </div>

          {hasRail && (
            <aside className="home-rail">
              {checkinStatus && <WeeklyCheckIn status={checkinStatus} />}
              {hasRailPanels && (
                <div className={`home-rail__panels${hasReviewPanel ? ' has-review' : ''}`}>
                  {hasProgressPanel && p && (
                    <section className="rail-panel progress-panel">
                      <div className="rail-panel__head">
                        <div>
                          <div className="eyebrow">YOUR PROGRESS</div>
                          <h2>今天的节奏</h2>
                        </div>
                        {entry?.phraseDone && entry.wordDone && <CircleCheck size={19} color="var(--color-primary)" />}
                      </div>
                      <div className="progress-summary">
                        <span className="progress-summary__value">{progressTotal ? Math.min(100, Math.round(completed / progressTotal * 100)) : 0}%</span>
                        <span className="hint">今日完成</span>
                      </div>
                      {!todayDone && (
                        <>
                          <div className="rail-progress-row">
                            <span>短语</span>
                            <div className="track grow"><div className="fill" style={{ width: `${phraseProgress}%` }} /></div>
                            <b>{p.phrases_learned}/{p.phrases_total}</b>
                          </div>
                          <div className="rail-progress-row">
                            <span>单词</span>
                            <div className="track grow"><div className="fill" style={{ width: `${wordProgress}%` }} /></div>
                            <b>{p.words_learned}/{p.words_total}</b>
                          </div>
                        </>
                      )}
                    </section>
                  )}

                  {hasReviewPanel && data && (
                    <section className="review-cta rail-panel">
                      <div className="review-cta__eyebrow">SPACED REVIEW</div>
                      <div className="row" style={{ gap: 8 }}>
                        <span className="review-cta__title">今天复习一下</span>
                        <span className="badge-num">{data.review.due_count}</span>
                      </div>
                      <div className="review-cta__desc">
                        有 {data.review.due_count} 个内容到了复习时间，趁热巩固。
                      </div>
                      <button className="review-cta__go" onClick={() => navigate('/practice/review')}>
                        开始复习 <ArrowRight size={14} />
                      </button>
                    </section>
                  )}

                  {hasTomorrowPanel && data?.tomorrow && (
                    <section className="tomorrow-strip rail-panel anim-in">
                      <span className="tomorrow-strip__label">明日主题</span>
                      <div className="grow">
                        <div className="tomorrow-strip__title">
                          {data.tomorrow.theme_zh}
                          <span>{data.tomorrow.theme_en}</span>
                        </div>
                        <div className="tomorrow-strip__sub">明天推送 · {data.tomorrow.category_zh || '日常'}</div>
                      </div>
                    </section>
                  )}
                </div>
              )}
            </aside>
          )}
        </div>
      )}
    </div>
  )
}

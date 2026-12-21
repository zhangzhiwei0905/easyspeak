import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, CalendarDays, ChevronLeft, ChevronRight, CircleCheck, Clock, Download, MoonStar, RotateCcw, WifiOff } from 'lucide-react'
import { api } from '../lib/api'
import { getAuthProfile, onAuthProfileChange } from '../lib/auth'
import { difficultyMeta, type DifficultyTier } from '../lib/difficulty'
import { useApi } from '../hooks/useApi'
import type { CheckInStatus, TodayResponse } from '../types/api'
import { formatDateCn, isLateNightWindow, isToday, parseDate, toDateStr, todayCN, todayStr } from '../lib/format'
import { trackHomeViewedOnce } from '../lib/funnel'
import { isWebAppDownloadVisible } from '../lib/appDownload'
import { minutesText } from '../lib/quota'
import { ErrorState, EmptyState } from '../components/States'
import {
  readCheckInSnapshot, readTodaySnapshot, writeCheckInSnapshot, writeTodaySnapshot,
} from '../lib/homeCache'
import PhraseCard from '../components/PhraseCard'
import WordRow from '../components/WordRow'
import AppDownloadModal from '../components/AppDownloadModal'

import { resolveLearnEntry } from '../lib/learningPersistence'
import ThemeCover from '../components/ThemeCover'
import DailyReleaseNotice from '../components/DailyReleaseNotice'
import WeeklyCheckIn from '../components/WeeklyCheckIn'
import { InAppStreakNudge } from '../components/CheckInReminderCard'
import CampEntryCard from '../components/CampEntryCard'

function HomeSkeleton() {
  return (
    <div className="home-skeleton" role="status" aria-label="正在加载今日学习内容">
      <span className="sr-only">加载中</span>
      <div className="home-skeleton__hero">
        <div className="home-skeleton__cover" />
        <div className="home-skeleton__line is-sm" />
        <div className="home-skeleton__line is-lg" />
        <div className="home-skeleton__line is-md" />
        <div className="home-skeleton__cta" />
      </div>
      <div className="home-skeleton__cards">
        <div className="home-skeleton__card">
          <div className="home-skeleton__line is-md" />
          <div className="home-skeleton__line is-sm" />
        </div>
        <div className="home-skeleton__card">
          <div className="home-skeleton__line is-md" />
          <div className="home-skeleton__line is-sm" />
        </div>
      </div>
    </div>
  )
}

export default function Home() {
  const navigate = useNavigate()
  const [date, setDate] = useState(todayStr)
  const [difficultyPref, setDifficultyPref] = useState<DifficultyTier>(() => {
    const p = getAuthProfile()
    return p.effectiveDifficultyToday ?? p.difficultyPreference
  })
  const [slowFlag, setSlowFlag] = useState(false)
  const [downloadOpen, setDownloadOpen] = useState(false)
  const refreshedRelease = useRef<string | null>(null)
  const refreshedDeadline = useRef<string | null>(null)
  const showDownload = isWebAppDownloadVisible()
  const today = todayStr()
  const isTodayView = isToday(date)

  useEffect(() => onAuthProfileChange((p) => {
    setDifficultyPref(p.effectiveDifficultyToday ?? p.difficultyPreference)
  }), [])

  const todaySeed = useMemo(
    () => (isTodayView ? readTodaySnapshot(date, difficultyPref) : null),
    [isTodayView, date, difficultyPref],
  )
  const checkInSeed = useMemo(() => readCheckInSnapshot(today), [today])

  const { data, loading, revalidating, error, refresh } = useApi<TodayResponse>(
    () =>
      isTodayView
        ? api.get<TodayResponse>('/daily/today')
        : api.get<TodayResponse>(`/daily/date/${date}`),
    [date, difficultyPref],
    { initialData: todaySeed },
  )
  const checkin = useApi<CheckInStatus>(
    () => api.get('/checkin/me'),
    [],
    { initialData: checkInSeed },
  )
  const refreshCheckIn = checkin.refresh

  useEffect(() => {
    if (isTodayView && !loading && !revalidating && !error && data) {
      writeTodaySnapshot(date, difficultyPref, data)
      if (data.content) {
        trackHomeViewedOnce(data.business_date || todayCN())
      }
    }
  }, [isTodayView, date, difficultyPref, loading, revalidating, error, data])

  useEffect(() => {
    if (!checkin.loading && !checkin.revalidating && !checkin.error && checkin.data) {
      writeCheckInSnapshot(today, checkin.data)
    }
  }, [today, checkin.loading, checkin.revalidating, checkin.error, checkin.data])

  const syncing = loading || revalidating
  useEffect(() => {
    if (!syncing) {
      const clearTimer = window.setTimeout(() => setSlowFlag(false), 0)
      return () => window.clearTimeout(clearTimer)
    }
    const timer = window.setTimeout(() => setSlowFlag(true), 1000)
    return () => window.clearTimeout(timer)
  }, [syncing])
  const slowSync = syncing && slowFlag

  useEffect(() => {
    if (!error || error === '__AUTH__') return
    const onOnline = () => {
      refresh()
      refreshCheckIn()
    }
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [error, refresh, refreshCheckIn])

  const shiftDate = (delta: number) => {
    const d = parseDate(date)
    d.setDate(d.getDate() + delta)
    const next = toDateStr(d)
    if (delta > 0 && next > todayStr()) return
    setDate(next)
  }

  const { date: dateCn, weekday } = formatDateCn(date)
  const content = data?.content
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
  useEffect(() => {
    if (!isTodayView || locked || !data?.checkin_deadline_at) return
    const deadlineAt = Date.parse(data.checkin_deadline_at)
    if (!Number.isFinite(deadlineAt)) return
    const deadlineKey = data.checkin_deadline_at
    const delay = deadlineAt - Date.now()
    const refreshCutoff = () => {
      if (refreshedDeadline.current === deadlineKey) return
      refreshedDeadline.current = deadlineKey
      setDate(todayStr())
      refresh()
      refreshCheckIn()
    }
    const timer = window.setTimeout(
      refreshCutoff, Math.max(0, Math.min(delay + 100, 2_147_483_647)),
    )
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() >= deadlineAt) refreshCutoff()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [isTodayView, locked, data?.checkin_deadline_at, refresh, refreshCheckIn])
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
  const checkedInPartial = isTodayView && !hasActiveSession && !todayDone
    && !!checkinStatus?.checked_in && !!entry?.phraseDone && !entry?.wordDone
    && (content?.words.length ?? 0) > 0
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
        <div className="home-topbar__actions">
          {showDownload && (
            <button
              type="button"
              className="home-download-btn"
              onClick={() => setDownloadOpen(true)}
            >
              <Download size={14} aria-hidden />
              下载 App
            </button>
          )}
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
        </div>
      </header>

      <div className="home-kicker">
        <span>{isTodayView ? '今日学习' : '历史内容'}</span>
        <span className="mono">{date}</span>
      </div>

      {slowSync && !error && (
        <div className="home-sync-banner" role="status">
          <span>网络较慢，正在同步今日最新内容…</span>
        </div>
      )}

      {error && error !== '__AUTH__' && content && (
        <div className="home-sync-banner is-offline" role="status">
          <span className="home-sync-banner__msg">
            <WifiOff size={15} />
            <span>网络连接不稳定，当前展示已缓存内容</span>
          </span>
          <button
            type="button"
            className="home-sync-banner__retry"
            onClick={() => {
              refresh()
              checkin.refresh()
            }}
          >
            <RotateCcw size={13} />
            重试
          </button>
        </div>
      )}

      {isTodayView && <CampEntryCard />}

      {loading && !content && <HomeSkeleton />}

      {error && error !== '__AUTH__' && !content && <ErrorState message={error} onRetry={refresh} />}

      {!loading && !error && !content && checkinStatus && (
        <div className="home-weekly-standalone">
          <WeeklyCheckIn status={checkinStatus} />
        </div>
      )}

      {!loading && !error && locked && (
        <DailyReleaseNotice
          releaseAt={data?.release_at}
          todayPreview={data?.today_preview}
          previousContent={data?.previous_content}
          reviewDueCount={data?.review?.due_count ?? 0}
          onViewYesterday={() =>
            data?.previous_content ? navigate(`/detail/${data.previous_content.id}`) : shiftDate(-1)
          }
          onGoReview={() => navigate('/practice/review', { replace: true })}
        />
      )}

      {!loading && !error && !content && !locked && (
        <EmptyState
          title={isTodayView ? '今日内容尚未准备好' : '暂无内容'}
          desc={isTodayView ? '内容开放时间已到，但当前还没有可学习的内容，请稍后再来。' : `${dateCn} ${weekday} 暂无推送内容，内容每天更新`}
        />
      )}

      {content && (
        <>
          {isTodayView && !todayDone && !checkedInPartial && isLateNightWindow() && (
            <div className="home-late-night-note" role="status">
              <MoonStar size={14} aria-hidden />
              <span>深夜打卡时段 · 04:00 前完成将计入当日打卡</span>
            </div>
          )}
          {isTodayView && !todayDone && checkinStatus && !checkinStatus.checked_in && (
            <InAppStreakNudge
              status={checkinStatus}
              onStart={() =>
                navigate(
                  nextReview ? '/practice/review' : `/learn/${content.id}/${nextLearnType}`,
                  nextReview ? { replace: true } : undefined,
                )
              }
            />
          )}
          <div className="home-layout">
          <div className="home-main">
            <section className="push-card anim-in stagger-in" key={content.id}>
              <ThemeCover className="theme-cover" theme={content.theme_zh} category={content.category} imageUrl={content.image_url} />
              <div className="push-card__tier-bar">
                <div className="push-card__eyebrow">DAILY THEME · {content.category_zh || '日常表达'}</div>
                {(() => {
                  const meta = difficultyMeta(content.difficulty ?? data?.difficulty, content.cefr_level ?? data?.cefr_level)
                  return <span className={meta.pillClass}>{meta.badgeText}</span>
                })()}
              </div>
              {data?.fallback_from_difficulty && (
                <div className="push-card__fallback" role="note">
                  当日暂无{difficultyMeta(data.fallback_from_difficulty).label}版本，已为你展示{difficultyMeta(content.difficulty ?? data?.difficulty, content.cefr_level ?? data?.cefr_level).badgeText}内容
                </div>
              )}
              <div className="push-card__zh">{content.theme_zh}</div>
              <div className="push-card__en">{content.theme_en}</div>
              {content.introduction && <div className="push-card__intro">{content.introduction}</div>}
              {!todayDone && !checkedInPartial && (
                <div className="push-card__stats">
                  {content.phrases.length} 个短语 · {content.words.length} 个单词
                </div>
              )}
              {isTodayView && p && progressTotal > 0 && !todayDone && !checkedInPartial && (
                <div className="mobile-lesson-progress">
                  <div><span>今日进度</span><span className="num">{completed}/{progressTotal}</span></div>
                  <div className="track"><div className="fill" style={{ width: `${Math.min(100, completed / progressTotal * 100)}%` }} /></div>
                </div>
              )}
              {(todayDone || checkedInPartial) && (
                <div className="daily-done">
                  <span className="daily-done__check pop-in">
                    <CircleCheck size={30} strokeWidth={1.8} />
                  </span>
                  <div className="daily-done__copy rise" style={{ animationDelay: '0.12s' }}>
                    <div className="daily-done__title">今日打卡完成</div>
                    <div className="daily-done__sub">
                      {checkinStatus?.checked_in && checkinStatus.reward_seconds > 0
                        ? `签到奖励 +${minutesText(checkinStatus.reward_seconds)} 分钟已到账`
                        : checkedInPartial
                          ? '已完成短语课，可继续加练今日单词'
                          : data?.tomorrow?.theme_zh ? `保持节奏，明天「${data.tomorrow.theme_zh}」见` : '保持节奏，明天继续'}
                    </div>
                  </div>
                </div>
              )}
              {(todayDone || checkedInPartial) && checkinStatus?.checked_in && (
                <div className="daily-reward">
                  <Clock size={15} aria-hidden />
                  <span>本周连续第 {checkinStatus.streak_day}/{checkinStatus.reward_days} 天</span>
                  <span className="daily-reward__next">明天 +{minutesText(checkinStatus.next_reward_seconds)} 分钟</span>
                  {__CONVERSATION_ENABLED__ && (
                    <button
                      className="daily-reward__link"
                      type="button"
                      onClick={() => navigate(`/conversation?mode=topic&contentId=${content.id}`)}
                    >
                      场景实战<ArrowRight size={13} aria-hidden />
                    </button>
                  )}
                </div>
              )}
              {isTodayView && !todayDone && !checkedInPartial && (
                <div className="push-card__btns">
                  <button
                    className="push-card__btn"
                    onClick={() => navigate(nextReview ? '/practice/review' : `/learn/${content.id}/${nextLearnType}`, nextReview ? { replace: true } : undefined)}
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
              {checkedInPartial && (
                <div className="push-card__btns">
                  <button
                    className="push-card__btn"
                    onClick={() => navigate(`/learn/${content.id}/word`)}
                  >
                    加练今日单词（可选）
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
                    <button className="push-card__btn" onClick={() => navigate('/practice/review', { replace: true })}>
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
                        {data.review.due_count > 20
                          ? `今日建议轻复习 20 项（共 ${data.review.due_count} 项待复习），随时可分批巩固。`
                          : `有 ${data.review.due_count} 个内容到了复习时间，趁热巩固。`}
                      </div>
                      <button className="review-cta__go" onClick={() => navigate('/practice/review', { replace: true })}>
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
        </>
      )}
      {downloadOpen && <AppDownloadModal onClose={() => setDownloadOpen(false)} />}
    </div>
  )
}

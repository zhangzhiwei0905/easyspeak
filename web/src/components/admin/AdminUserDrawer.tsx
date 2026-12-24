import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, Sliders, Trash2, X } from 'lucide-react'
import { adminApi } from '../../lib/adminApi'
import { useAdminApi } from '../../hooks/useAdminApi'
import { difficultyMeta, scenarioLabel } from '../../lib/difficulty'
import { describeExceptionImpact } from '../../lib/exceptionLabels'
import { durationText } from '../../lib/format'
import { formatJourneyStop, formatTimelineSummary } from '../../lib/funnelLabels'
import type { AdminUser, AdminUserLearningJourney } from '../../types/admin'
import {
  accountTypeLabel,
  emptyNotifReason,
  fmtDateTime,
  formatNativeVersionText,
  nativeVersionTargetTitle,
  notificationKindLabel,
  otaVersionTargetTitle,
  platformLabel,
  studyPlatformsSummary,
  userIdentity,
} from './userFormatters'

type DrawerTab = 'overview' | 'journey' | 'notifications'

export default function AdminUserDrawer({
  user,
  latestAppVersion,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  onClose,
  onRequestAdjustQuota,
  onRequestDelete,
}: {
  user: AdminUser
  latestAppVersion?: string | null
  hasPrev: boolean
  hasNext: boolean
  onPrev: () => void
  onNext: () => void
  onClose: () => void
  onRequestAdjustQuota: (user: AdminUser) => void
  onRequestDelete: (user: AdminUser) => void
}) {
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('overview')

  const journey = useAdminApi<AdminUserLearningJourney>(
    () => adminApi.get(`/admin/users/${encodeURIComponent(user.user_id)}/learning-journey`),
    [user.user_id],
  )

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const diffMeta = difficultyMeta(user.difficulty_preference)
  const surveyStatus = user.survey_completed
    ? '已完成问卷'
    : user.survey_skipped
      ? '已跳过问卷'
      : '待填写问卷'
  const scenarioText = user.learning_scenarios && user.learning_scenarios.length > 0
    ? user.learning_scenarios.map(scenarioLabel).join('、')
    : '-'
  const conversationSecs = user.conversation_seconds ?? 0
  const conversationCnt = user.conversation_sessions ?? 0
  const conversationDurationText = conversationCnt > 0
    ? `${durationText(conversationSecs)}（${conversationCnt} 次）`
    : durationText(conversationSecs)

  const cv = user.client_version
  const nativeText = formatNativeVersionText(cv)
  const nativePlatText = cv?.native_platform ? platformLabel(cv.native_platform) : ''
  const nativeDetailText = nativeText
    ? `${nativePlatText ? `${nativePlatText} ` : ''}${nativeText}${
      cv?.native_latest === true ? '（最新）' : cv?.native_latest === false ? '（待更新）' : ''
    }`
    : '待上报'
  const otaDetailText = cv?.ota_version
    ? `v${cv.ota_version}${
      cv.ota_latest === true
        ? '（已是最新）'
        : cv.ota_latest === false
          ? `（待更新至 v${cv.target_ota_version}）`
          : ''
    }`
    : '待上报'
  const targetWeb = latestAppVersion || cv?.target_ota_version
  const webDetailText = cv?.web_version
    ? `v${cv.web_version}${
      targetWeb ? (cv.web_version === targetWeb ? '（最新）' : `（线上 v${targetWeb}）`) : ''
    }`
    : null

  return (
    <>
      <div className="au-drawer-backdrop" onClick={onClose} aria-hidden />
      <aside
        className="au-drawer"
        role="dialog"
        aria-modal="true"
        aria-label="用户详情"
      >
        <div className="au-drawer__head">
          <div className="au-drawer__top">
            <div>
              <div className="au-drawer__title-row">
                <h2>{userIdentity(user)}</h2>
                <span className={`admin-difficulty-pill is-${diffMeta.tier}`}>{diffMeta.badgeText}</span>
                {user.is_new && <span className="admin-pill is-published">新注册</span>}
              </div>
              <p className="au-drawer__sub">
                {accountTypeLabel(user.account_type)} · {user.openid}
                {user.nickname ? ` · ${user.nickname}` : ''}
                {user.created_at ? ` · 注册于 ${fmtDateTime(user.created_at)}` : ''}
              </p>
            </div>
            <button type="button" className="icon-button" aria-label="关闭用户详情" onClick={onClose}>
              <X size={18} />
            </button>
          </div>

          <div className="au-drawer__actions">
            <div className="au-drawer__pager">
              <button type="button" className="btn btn-outline btn-sm" disabled={!hasPrev} onClick={onPrev}>
                <ChevronLeft size={14} />上一位
              </button>
              <button type="button" className="btn btn-outline btn-sm" disabled={!hasNext} onClick={onNext}>
                下一位<ChevronRight size={14} />
              </button>
            </div>
            <div className="au-drawer__pager">
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => onRequestAdjustQuota(user)}
              >
                <Sliders size={14} />调整额度
              </button>
              <button
                type="button"
                className="btn btn-outline btn-sm is-danger"
                onClick={() => onRequestDelete(user)}
              >
                <Trash2 size={14} />删除用户
              </button>
            </div>
          </div>
        </div>

        <div className="au-drawer__tabs" role="tablist" aria-label="用户详情标签页">
          {([
            { key: 'overview' as const, label: '概览资料' },
            { key: 'journey' as const, label: '学习轨迹' },
            { key: 'notifications' as const, label: '通知推送' },
          ]).map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={drawerTab === tab.key}
              className={`au-drawer__tab${drawerTab === tab.key ? ' is-active' : ''}`}
              onClick={() => setDrawerTab(tab.key)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="au-drawer__body">
          {drawerTab === 'overview' && (
            <>
              <section className="au-drawer__section">
                <h3>端来源与客户端版本</h3>
                <div className="au-kv-grid">
                  <div className="au-kv"><span>注册来源端</span><strong>{platformLabel(user.register_platform)}</strong></div>
                  <div className="au-kv"><span>最近学习端</span><strong>{user.last_study_platform ? platformLabel(user.last_study_platform) : '暂无记录'}</strong></div>
                  <div className="au-kv"><span>学习使用端</span><strong>{studyPlatformsSummary(user)}</strong></div>
                  <div className="au-kv" title={nativeVersionTargetTitle(cv)}><span>客户端底座</span><strong>{nativeDetailText}</strong></div>
                  <div className="au-kv" title={otaVersionTargetTitle(cv)}><span>OTA 热更新</span><strong>{otaDetailText}</strong></div>
                  {webDetailText && <div className="au-kv"><span>网页端版本</span><strong>{webDetailText}</strong></div>}
                  {cv?.updated_at && <div className="au-kv"><span>版本上报时间</span><strong>{fmtDateTime(cv.updated_at)}</strong></div>}
                </div>
              </section>

              <section className="au-drawer__section">
                <h3>学习进度与记忆表现</h3>
                <div className="au-kv-grid">
                  <div className="au-kv"><span>当前连续学习</span><strong>{user.active_streak_days ?? user.study_streak} 天</strong></div>
                  {user.checked_in_today !== undefined && (
                    <>
                      <div className="au-kv"><span>今日打卡</span><strong>{user.checked_in_today ? '已打卡' : '未打卡'}</strong></div>
                      <div className="au-kv"><span>累计打卡天数</span><strong>{user.checkin_days ?? 0} 天</strong></div>
                    </>
                  )}
                  <div className="au-kv"><span>累计学习天数</span><strong>{user.total_study_days} 天</strong></div>
                  <div className="au-kv"><span>最近活跃日</span><strong>{user.last_active_date ?? user.last_study_date ?? '-'}</strong></div>
                  <div className="au-kv"><span>已学条目</span><strong>{user.learned_items}</strong></div>
                  <div className="au-kv"><span>平均记忆等级</span><strong>{user.avg_mastery ?? '-'}</strong></div>
                  <div className="au-kv"><span>学习次数</span><strong>{user.learn_sessions}</strong></div>
                  <div className="au-kv"><span>学习时长</span><strong>{durationText(user.learn_seconds)}</strong></div>
                  <div className="au-kv"><span>最近活跃</span><strong>{fmtDateTime(user.last_active_at ?? user.last_learn_at)}</strong></div>
                  <div className="au-kv"><span>测验答题</span><strong>{user.quiz_answers}</strong></div>
                  <div className="au-kv"><span>复习次数</span><strong>{user.review_count}</strong></div>
                  <div className="au-kv"><span>已获成就</span><strong>{user.achievements}</strong></div>
                </div>
              </section>

              <section className="au-drawer__section">
                <h3>AI 语音额度与问卷画像</h3>
                <div className="au-kv-grid">
                  <div className="au-kv"><span>AI 对话使用时长</span><strong>{conversationDurationText}</strong></div>
                  <div className="au-kv">
                    <span>AI 语音余额</span>
                    <strong>
                      {user.quota_initialized === false
                        ? `${durationText(user.balance_seconds)}（未激活）`
                        : durationText(user.balance_seconds)}
                    </strong>
                  </div>
                  <div className="au-kv"><span>推送难度</span><strong>{diffMeta.badgeText}</strong></div>
                  <div className="au-kv"><span>问卷状态</span><strong>{surveyStatus}</strong></div>
                  <div className="au-kv au-kv--wide"><span>学习场景</span><strong>{scenarioText}</strong></div>
                </div>
              </section>
            </>
          )}

          {drawerTab === 'journey' && (
            <section className="au-drawer__section" aria-label="学习轨迹">
              <div className="au-drawer__section-head">
                <h3>学习轨迹</h3>
                {journey.data?.last_stop && (
                  <span className="admin-journey-stop">{formatJourneyStop(journey.data.last_stop)}</span>
                )}
              </div>
              {journey.loading && !journey.data ? (
                <p className="admin-user-notif-empty">正在读取学习轨迹…</p>
              ) : journey.error || !journey.data ? (
                <p className="admin-user-notif-empty">暂无学习轨迹记录。</p>
              ) : (
                <>
                  {journey.data.problems.length > 0 && (
                    <div className="admin-journey-problems">
                      {journey.data.problems.map((prob) => {
                        const impact = describeExceptionImpact(prob.error_code, prob.stage).impact
                        return (
                          <div key={`${prob.error_code}:${prob.stage ?? ''}`} className="admin-journey-problem">
                            <span>{impact || prob.reason}</span>
                            <span className="mono">{prob.count} 次 · {fmtDateTime(prob.last_at)}</span>
                          </div>
                        )
                      })}
                    </div>
                  )}
                  {journey.data.timeline.length > 0 ? (
                    <div className="admin-journey-timeline">
                      {journey.data.timeline.map((item, idx) => {
                        const summary = formatTimelineSummary(item)
                        return (
                          <div key={`${item.at}-${item.event}-${idx}`} className={`admin-journey-item is-${item.kind}`}>
                            <div className="admin-journey-item__main">
                              <strong>{summary.title}</strong>
                              {summary.detail && <span>{summary.detail}</span>}
                            </div>
                            <time className="mono">{fmtDateTime(item.at)}</time>
                          </div>
                        )
                      })}
                    </div>
                  ) : (
                    <p className="admin-user-notif-empty">暂无漏斗与学习事件记录。</p>
                  )}
                </>
              )}
            </section>
          )}

          {drawerTab === 'notifications' && (
            <section className="au-drawer__section" aria-label="用户通知偏好与最近推送">
              <div className="admin-user-notif-panel__head">
                <strong>通知提醒偏好</strong>
                {user.reminder_settings?.reminder_enabled ? (
                  <span className="admin-notif-status is-on">已开启通知</span>
                ) : (
                  <span className="admin-notif-status is-off">已关闭通知</span>
                )}
              </div>

              {user.reminder_settings?.reminder_enabled ? (
                <>
                  <div className="admin-user-notif-prefs-grid">
                    <div className="admin-user-notif-pref">
                      <span>09:00 每日主题推送</span>
                      <strong>{user.reminder_settings.morning_reminder_enabled !== false ? '已开启' : '已关闭'}</strong>
                    </div>
                    <div className="admin-user-notif-pref">
                      <span>每日打卡状态提醒</span>
                      <strong>
                        {user.reminder_settings.evening_nudge_enabled !== false
                          ? `已开启（${user.reminder_settings.evening_nudge_time || '20:30'}）`
                          : '已关闭'}
                      </strong>
                    </div>
                    <div className="admin-user-notif-pref">
                      <span>打卡后 AI 场景实战</span>
                      <strong>{user.reminder_settings.ai_practice_reminder_enabled !== false ? '已开启' : '已关闭'}</strong>
                    </div>
                  </div>

                  <div className="admin-user-notif-recent">
                    <div className="admin-user-notif-recent__title">最近收到的两次通知</div>
                    {(user.recent_notifications ?? []).length > 0 ? (
                      <div className="admin-notif-list">
                        {(user.recent_notifications ?? []).slice(0, 2).map((item, idx) => (
                          <div key={`${item.sent_at}-${item.kind}-${idx}`} className={`admin-notif-item is-${item.kind}`}>
                            <div className="admin-notif-item__meta">
                              <span className="admin-notif-item__meta-left">
                                <span className="admin-notif-item__seq">{idx === 0 ? '最新' : '上一条'}</span>
                                <span className="admin-notif-item__tag">{notificationKindLabel(item.kind)}</span>
                              </span>
                              <span className="admin-notif-item__time mono">{fmtDateTime(item.sent_at)}</span>
                            </div>
                            <div className="admin-notif-item__title">{item.title}</div>
                            <div className="admin-notif-item__body">{item.body}</div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="admin-user-notif-empty">
                        {emptyNotifReason(user.reminder_settings.permission_state, true)}
                      </p>
                    )}
                  </div>
                </>
              ) : (
                <p className="admin-user-notif-empty">该用户未开启或已关闭通知提醒。</p>
              )}
            </section>
          )}
        </div>
      </aside>
    </>
  )
}

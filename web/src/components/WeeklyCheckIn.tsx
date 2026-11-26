import { CircleCheck, Mic } from 'lucide-react'
import { buildWeeklyCheckIn, shortDateLabel } from '../lib/checkin'
import { minutesText } from '../lib/quota'
import type { CheckInStatus } from '../types/api'

function dayLabel(
  day: ReturnType<typeof buildWeeklyCheckIn>['days'][number],
  status: CheckInStatus,
): string {
  const dateLabel = `${day.weekday} ${shortDateLabel(day.date)}`
  if (day.checked) {
    const earned = day.rewardSeconds ?? status.reward_seconds
    return `${dateLabel}，已打卡，获得 ${minutesText(earned)} 分钟 AI 语音对话时长`
  }
  if (day.isToday) {
    return `${dateLabel}，今天，完成学习可领 ${minutesText(status.reward_seconds)} 分钟 AI 语音对话时长`
  }
  if (day.isPast) return `${dateLabel}，未打卡`
  return `${dateLabel}，未来日期`
}

export default function WeeklyCheckIn({ status }: { status: CheckInStatus }) {
  const week = buildWeeklyCheckIn(status)
  if (week.days.length !== 7) return null

  return (
    <section className="home-weekly" aria-label="本周学习打卡">
      <div className="home-weekly__head">
        <div className="home-weekly__title">
          <h2>本周打卡</h2>
          <p className="home-weekly__summary">
            <span>已打卡 <strong>{week.checkedCount}/7</strong></span>
            <span>本周已领 <strong>{minutesText(week.earnedSeconds)} 分钟</strong></span>
          </p>
        </div>
        <span className={`home-weekly__badge${status.checked_in ? ' is-done' : ''}`}>
          <Mic size={12} aria-hidden />
          {status.checked_in
            ? `已到账 +${minutesText(status.reward_seconds)} 分钟`
            : `今日奖励 +${minutesText(status.reward_seconds)} 分钟`}
        </span>
      </div>

      <div className="home-weekly__progress">
        <div
          className="home-weekly__bar"
          role="progressbar"
          aria-label="本周打卡进度"
          aria-valuemin={0}
          aria-valuemax={week.days.length}
          aria-valuenow={week.checkedCount}
          aria-valuetext={`本周已打卡 ${week.checkedCount}/${week.days.length} 天`}
        >
          {week.days.map((day) => {
            const classes = ['home-weekly__segment']
            if (day.checked) classes.push('is-done')
            if (day.isToday) classes.push('is-today')
            if (!day.checked && day.isPast) classes.push('is-missed')
            if (!day.isToday && !day.isPast) classes.push('is-upcoming')
            return (
              <span key={day.date} className={classes.join(' ')} aria-hidden>
                {day.checked
                  ? <CircleCheck size={13} strokeWidth={2.8} />
                  : day.isToday
                    ? <span className="home-weekly__today-dot" />
                    : day.isPast
                      ? <span className="home-weekly__miss-dash" />
                      : null}
              </span>
            )
          })}
        </div>

        <ol className="home-weekly__days" aria-label="周一至周日打卡情况">
          {week.days.map((day) => {
            const classes = ['home-weekly__day']
            if (day.checked) classes.push('is-done')
            if (day.isToday) classes.push('is-today')
            if (!day.checked && day.isPast) classes.push('is-missed')
            if (!day.isToday && !day.isPast) classes.push('is-upcoming')
            return (
              <li
                key={day.date}
                className={classes.join(' ')}
                aria-label={dayLabel(day, status)}
                aria-current={day.isToday ? 'date' : undefined}
                title={dayLabel(day, status)}
              >
                <span className="home-weekly__weekday" aria-hidden>{day.weekday}</span>
              </li>
            )
          })}
        </ol>
      </div>

      <p className="home-weekly__foot">
        <span>
          {status.checked_in
            ? `本轮 7 天中的第 ${status.streak_day} 天`
            : `本轮 7 天中的第 ${status.streak_day} 天 · 完成学习后到账`}
        </span>
        <span className="home-weekly__next">
          {status.checked_in
            ? `明日 +${minutesText(status.next_reward_seconds)} 分钟`
            : `今日完成后 · 明日 +${minutesText(status.next_reward_seconds)} 分钟`}
        </span>
      </p>
    </section>
  )
}

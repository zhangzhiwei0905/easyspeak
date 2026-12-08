"""Learning-completion check-ins: a Monday-to-Sunday 7-day weekly reward cycle."""
from datetime import date, timedelta
from typing import Optional

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.checkin import LearningCheckIn
from app.models.quota import QuotaTransaction
from app.models.user import User
from app.utils.publication import study_business_date
from app.utils.quota import ensure_quota


CHECKIN_REWARDS_SECONDS = (300, 360, 420, 480, 540, 600, 900)


def week_start_for(day: date) -> date:
    """Return Monday of the ISO week containing day."""
    return day - timedelta(days=day.weekday())


def reward_for_streak_day(streak_day: int) -> int:
    """Days 1-7 map to 5/6/7/8/9/10/15 minutes."""
    index = max(1, min(7, streak_day)) - 1
    return CHECKIN_REWARDS_SECONDS[index]


def checkin_status(db: Session, openid: str, today: Optional[date] = None) -> dict:
    """Return this week's Mon-Sun consecutive reward cycle, today's state and history."""
    today = today or study_business_date()
    week_start = week_start_for(today)
    rows = (
        db.query(LearningCheckIn)
        .filter(LearningCheckIn.openid == openid)
        .order_by(LearningCheckIn.local_date.desc())
        .limit(400)
        .all()
    )
    by_date = {row.local_date: row for row in rows}
    today_row = by_date.get(today)
    if today_row is not None:
        streak_day = max(1, min(7, today_row.streak_day))
        reward_seconds = today_row.reward_seconds
        checked_in = True
    else:
        yesterday = today - timedelta(days=1)
        yesterday_row = by_date.get(yesterday) if yesterday >= week_start else None
        streak_day = 1 if yesterday_row is None else min(7, yesterday_row.streak_day + 1)
        reward_seconds = reward_for_streak_day(streak_day)
        checked_in = False

    day_in_cycle = max(1, min(7, streak_day))
    reward_days = [
        {
            "day": index + 1,
            "reward_seconds": reward,
            "checked": index + 1 < day_in_cycle or (checked_in and index + 1 == day_in_cycle),
            "today": index + 1 == day_in_cycle and not checked_in,
        }
        for index, reward in enumerate(CHECKIN_REWARDS_SECONDS)
    ]
    next_streak_day = 1 if today.weekday() == 6 else min(7, day_in_cycle + 1)
    return {
        "today": today.isoformat(),
        "checked_in": checked_in,
        "streak_day": day_in_cycle,
        "reward_seconds": reward_seconds,
        "days": reward_days,
        "next_reward_seconds": reward_for_streak_day(next_streak_day),
        "reward_days": len(CHECKIN_REWARDS_SECONDS),
        "checked_in_days": [
            {"date": row.local_date.isoformat(), "streak_day": row.streak_day,
             "reward_seconds": row.reward_seconds}
            for row in rows
        ],
    }


def grant_learning_checkin(
    db: Session, user: User, local_date: date,
) -> tuple[Optional[LearningCheckIn], int]:
    """Issue today's reward once; return (new row or None, balance_seconds).

    Callers already hold the user row lock. A duplicate row means another request
    won the race, so the existing balance is returned without topping up again.
    """
    quota = ensure_quota(db, user.openid, commit=False)
    # Serialize balance changes with conversation settlement/redeem writers.
    from app.utils.conversation_sessions import lock_quota
    quota = lock_quota(db, user.openid)
    existing = (
        db.query(LearningCheckIn)
        .filter_by(openid=user.openid, local_date=local_date)
        .first()
    )
    if existing is not None:
        return None, quota.balance_seconds

    week_start = week_start_for(local_date)
    if local_date > week_start:
        previous = (
            db.query(LearningCheckIn)
            .filter(
                LearningCheckIn.openid == user.openid,
                LearningCheckIn.local_date == local_date - timedelta(days=1),
            )
            .first()
        )
    else:
        previous = None
    streak_day = 1 if previous is None else min(7, previous.streak_day + 1)
    reward_seconds = reward_for_streak_day(streak_day)

    # Keep enough precision for the unique-key loser to reopen the quota row
    # instead of blocking the whole learning transaction.
    try:
        with db.begin_nested():
            row = LearningCheckIn(
                openid=user.openid,
                local_date=local_date,
                streak_day=streak_day,
                reward_seconds=reward_seconds,
            )
            db.add(row)
            db.flush()
    except IntegrityError:
        return None, quota.balance_seconds

    quota.balance_seconds += reward_seconds
    quota.gifted_seconds += reward_seconds
    transaction = QuotaTransaction(
        openid=user.openid,
        kind="check_in",
        amount_seconds=reward_seconds,
        balance_after=quota.balance_seconds,
        note=f"每周学习签到 第 {streak_day} 天",
    )
    db.add(transaction)
    db.flush()
    row.quota_transaction_id = transaction.id
    db.flush()
    return row, quota.balance_seconds


def checkin_feedback(
    db: Session, user: User, local_date: date,
) -> dict:
    """Response payload attached to a learning report after the reward attempt."""
    status = checkin_status(db, user.openid, local_date)
    return {
        "checked_in": status["checked_in"],
        "streak_day": status["streak_day"],
        "reward_seconds": status["reward_seconds"],
        "next_reward_seconds": status["next_reward_seconds"],
        "reward_days": status["reward_days"],
    }

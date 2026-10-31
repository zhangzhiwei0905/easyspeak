"""Shared spaced repetition helpers."""

from datetime import datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

SHANGHAI_TZ = ZoneInfo("Asia/Shanghai")


def today_review_range(now: datetime) -> tuple[datetime, datetime]:
    """Return the current Shanghai calendar day range, expressed in UTC."""
    shanghai_now = now.astimezone(SHANGHAI_TZ)
    start = datetime.combine(shanghai_now.date(), time.min, tzinfo=SHANGHAI_TZ)
    end = start + timedelta(days=1)
    return start.astimezone(timezone.utc), end.astimezone(timezone.utc)


def today_review_cutoff(now: datetime) -> datetime:
    """Return the end of the current Shanghai day in UTC.

    Due-ness should be stable within a calendar day: anything that becomes due
    later today is already included, instead of appearing only when the exact
    minute arrives. Shared by the review and quiz routers so "due" means the
    same thing everywhere.
    """
    return today_review_range(now)[1]


def calculate_next_review_at(mastery: int, review_count: int, now: datetime) -> datetime:
    """Calculate the next review timestamp from the latest mastery result."""
    intervals = {
        0: 1,
        1: 1,
        2: 2,
        3: 5,
        4: 14,
        5: 30,
    }
    base_interval = intervals.get(mastery, 1)

    if review_count > 1 and mastery >= 3:
        base_interval = int(base_interval * (1.3 ** min(review_count - 1, 5)))

    return now + timedelta(days=min(base_interval, 90))

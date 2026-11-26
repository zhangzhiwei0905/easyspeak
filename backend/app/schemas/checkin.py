"""API payloads for learning-completion check-ins."""
from pydantic import BaseModel, Field


class CheckInFeedback(BaseModel):
    """Reward receipt attached to the report that completed today's lesson."""
    checked_in: bool = False
    streak_day: int = 0
    reward_seconds: int = 0
    next_reward_seconds: int = 0
    reward_days: int = 7


class CheckInDay(BaseModel):
    day: int
    reward_seconds: int
    checked: bool = False
    today: bool = False


class CheckedInDay(BaseModel):
    date: str
    streak_day: int
    reward_seconds: int


class CheckInStatus(BaseModel):
    today: str
    checked_in: bool
    streak_day: int
    reward_seconds: int
    days: list[CheckInDay] = Field(default_factory=list)
    next_reward_seconds: int
    reward_days: int = 7
    checked_in_days: list[CheckedInDay] = Field(default_factory=list)

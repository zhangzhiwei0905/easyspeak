"""Additive achievement feedback shared by activity responses."""

from typing import Optional

from pydantic import BaseModel, Field


class Achievement(BaseModel):
    id: str
    name: str
    icon: str
    desc: str
    category: str
    category_zh: str
    unlocked: bool = False
    unlocked_at: Optional[str] = None
    progress: int = 0
    target: int = 0
    suffix: str = ""


class AchievementFeedback(BaseModel):
    newly_unlocked: list[Achievement] = Field(default_factory=list)
    daily_completed: bool = False
    active_streak_days: int = 0

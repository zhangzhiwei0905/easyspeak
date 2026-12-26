"""Pydantic schemas for training camp user and admin endpoints."""
from typing import Any, Literal, Optional
from pydantic import BaseModel, Field


class CampEnrollRequest(BaseModel):
    channel: Literal["free", "redeem"]
    code: Optional[str] = Field(default=None, max_length=32)
    client_platform: Optional[str] = Field(default=None, max_length=16)


class CampOnboardingRequest(BaseModel):
    destination: str = Field(min_length=1, max_length=32)
    depart_window: str = Field(min_length=1, max_length=16)
    level: Optional[Literal["basic", "advanced"]] = None


class CampStepItemIn(BaseModel):
    item_id: str = Field(min_length=1, max_length=32)
    correct: Optional[bool] = None
    self_grade: Optional[Literal["forgot", "fuzzy", "known"]] = None
    replays: Optional[int] = Field(default=0, ge=0, le=50)


class CampStepSubmitRequest(BaseModel):
    items: list[CampStepItemIn] = Field(default_factory=list)
    viewed: list[str] = Field(default_factory=list)
    duration_sec: Optional[int] = Field(default=None, ge=0, le=7200)


class CampRoleplayStartRequest(BaseModel):
    day: int = Field(ge=1, le=7)


class AdminCampSettingsUpdate(BaseModel):
    slug: Optional[str] = Field(default=None, max_length=32)
    release_status: Optional[Literal["hidden", "coming_soon", "allowlist", "public"]] = None
    enabled: Optional[bool] = None
    public: Optional[bool] = None
    coming_soon: Optional[bool] = None
    allowlist: Optional[str] = None
    price_cents: Optional[int] = Field(default=None, ge=0, le=999900)
    original_price_cents: Optional[int] = Field(default=None, ge=0, le=999900)
    price_configured: Optional[bool] = None
    free_open_mode: Optional[Literal["timed", "always_free", "redeem_only"]] = None
    free_open_start_at: Optional[str] = None
    free_open_end_at: Optional[str] = None


class AdminCampStudentActionRequest(BaseModel):
    action: Literal["unlock_all", "lock_normal", "extend_window", "reset"]


class AdminCampRedeemGenerateRequest(BaseModel):
    count: int = Field(ge=1, le=200)
    slug: Optional[str] = Field(default=None, max_length=32)
    batch: Optional[str] = Field(default=None, max_length=64)
    note: Optional[str] = Field(default=None, max_length=500)


class CampUserBrief(BaseModel):
    slug: str
    episode: int = 1
    icon: str = "✈️"
    title: str
    short_title: str = ""
    eyebrow_en: str = ""
    subtitle: str
    level_tag: str = "A2–B1"
    price_cents: int
    original_price_cents: int
    price_configured: bool = True
    free_open_mode: str = "always_free"
    free_open_start_at: Optional[str] = None
    free_open_end_at: Optional[str] = None
    free_window_state: str = "always_free"
    free_enroll_available: bool = True
    release_status: str = "allowlist"
    can_enroll: bool = True
    preview_only: bool = False
    highlights_zh: list[str] = Field(default_factory=list)
    disclaimer_zh: Optional[str] = None
    enrollment: Optional[dict[str, Any]] = None


class CampMeResponse(BaseModel):
    visible: bool
    camps: list[CampUserBrief] = Field(default_factory=list)

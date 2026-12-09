"""Client ingestion and administrator responses for user exception logs."""
from typing import Literal, Optional, Union
from uuid import UUID

from pydantic import BaseModel, Field, field_validator


MetadataValue = Union[str, int, float, bool]


class ClientExceptionFrame(BaseModel):
    file: str = Field(min_length=1, max_length=240)
    line: Optional[int] = Field(default=None, ge=0)
    column: Optional[int] = Field(default=None, ge=0)


class ClientExceptionEvent(BaseModel):
    event_id: UUID
    code: str = Field(min_length=1, max_length=120)
    page: str = Field(min_length=1, max_length=240)
    error_name: Optional[str] = Field(default=None, max_length=80)
    frames: list[ClientExceptionFrame] = Field(default_factory=list, max_length=8)
    details: dict[str, MetadataValue] = Field(default_factory=dict)

    @field_validator("details")
    @classmethod
    def limit_details(cls, value: dict[str, MetadataValue]) -> dict[str, MetadataValue]:
        if len(value) > 24:
            raise ValueError("details supports at most 24 entries")
        return value


class ClientExceptionBatch(BaseModel):
    events: list[ClientExceptionEvent] = Field(default_factory=list, max_length=20)


class ClientExceptionAccepted(BaseModel):
    accepted: int


class UserExceptionOut(BaseModel):
    event_id: str
    occurred_at: str
    received_at: str
    user_id: Optional[str] = None
    authenticated: bool
    account_type: str
    account_label: str
    phone: Optional[str] = None
    source: Literal["server", "browser"]
    module: str
    kind: Literal["system", "business"]
    severity: Literal["error", "warning", "info"]
    error_code: str
    reason: str
    request_id: Optional[str] = None
    session_id: Optional[str] = None
    method: Optional[str] = None
    route: Optional[str] = None
    status_code: Optional[int] = None
    app_version: Optional[str] = None
    client_build: Optional[str] = None


class UserExceptionDetail(UserExceptionOut):
    metadata: dict[str, MetadataValue] = Field(default_factory=dict)


class UserExceptionList(BaseModel):
    total: int
    page: int
    pages: int
    size: int
    system_count: int
    business_count: int
    items: list[UserExceptionOut] = Field(default_factory=list)


class UserExceptionHealth(BaseModel):
    status: Literal["ok", "degraded"]
    queued: int
    dropped_count: int
    failed_batches: int
    persisted_count: int
    last_success_at: Optional[str] = None
    last_error_at: Optional[str] = None
    retained: int
    oldest_retained_at: Optional[str] = None


class UserExceptionSummaryContext(BaseModel):
    offline: int = 0
    muted: int = 0
    platforms: dict[str, int] = Field(default_factory=dict)
    versions: list[str] = Field(default_factory=list)


class UserExceptionSummaryGroup(BaseModel):
    error_code: str
    stage: Optional[str] = None
    module: str
    severity: Literal["error", "warning", "info"]
    reason: str
    count: int
    users: int
    last_seen: str
    context: UserExceptionSummaryContext = Field(default_factory=UserExceptionSummaryContext)


class UserExceptionSummaryResponse(BaseModel):
    days: int
    total_events: int
    groups: list[UserExceptionSummaryGroup] = Field(default_factory=list)

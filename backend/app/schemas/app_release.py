"""Pydantic schemas for mobile OTA and native release distribution."""
import re
from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator

SHA256_RE = re.compile(r"^[0-9a-fA-F]{64}$")
MIN_PUBLIC_RELEASE_NOTE_VERSION = "0.27.7"


def _validate_https_url(value: str) -> str:
    cleaned = (value or "").strip()
    if not cleaned.startswith("https://"):
        raise ValueError("下载地址必须以 https:// 开头")
    return cleaned


def _validate_sha256(value: str) -> str:
    cleaned = (value or "").strip().lower()
    if not SHA256_RE.fullmatch(cleaned):
        raise ValueError("sha256 必须是 64 位十六进制字符串")
    return cleaned


class OtaBundleConfig(BaseModel):
    version: str = Field(..., min_length=1, max_length=32)
    url: str = Field(..., max_length=500)
    sha256: str = Field(..., min_length=64, max_length=64)
    min_native_version: str = Field(default="0.26.0", min_length=1, max_length=32)
    min_native_build: int = Field(default=1, ge=1)
    notes: str = Field(default="", max_length=2000)
    mandatory: bool = False
    size_bytes: Optional[int] = Field(default=None, ge=0)
    published_at: Optional[str] = Field(default=None, max_length=64)

    @field_validator("version", "min_native_version")
    @classmethod
    def _strip_version(cls, value: str) -> str:
        cleaned = (value or "").strip()
        if not cleaned:
            raise ValueError("版本号不能为空")
        return cleaned

    @field_validator("url")
    @classmethod
    def _check_url(cls, value: str) -> str:
        return _validate_https_url(value)

    @field_validator("sha256")
    @classmethod
    def _check_sha256(cls, value: str) -> str:
        return _validate_sha256(value)


class NativePlatformConfig(BaseModel):
    latest_version: str = Field(..., min_length=1, max_length=32)
    latest_build: int = Field(..., ge=1)
    min_version: str = Field(default="0.1.0", min_length=1, max_length=32)
    min_build: int = Field(default=1, ge=1)
    url: str = Field(..., max_length=500)
    sha256: Optional[str] = Field(default=None, max_length=64)
    notes: str = Field(default="", max_length=2000)
    force_update: bool = False

    @field_validator("latest_version", "min_version")
    @classmethod
    def _strip_version(cls, value: str) -> str:
        cleaned = (value or "").strip()
        if not cleaned:
            raise ValueError("版本号不能为空")
        return cleaned

    @field_validator("url")
    @classmethod
    def _check_url(cls, value: str) -> str:
        return _validate_https_url(value)

    @field_validator("sha256")
    @classmethod
    def _check_optional_sha256(cls, value: Optional[str]) -> Optional[str]:
        if value is None or not value.strip():
            return None
        return _validate_sha256(value)


class PublishPendingOtaRequest(BaseModel):
    notes: str = Field(..., min_length=1, max_length=2000)
    min_native_version: Optional[str] = Field(default=None, min_length=1, max_length=32)
    min_native_build: Optional[int] = Field(default=None, ge=1)
    mandatory: Optional[bool] = None

    @field_validator("notes")
    @classmethod
    def _clean_notes(cls, value: str) -> str:
        cleaned = (value or "").strip()
        if not cleaned:
            raise ValueError("请填写面向用户的更新日志后再正式发布")
        return cleaned

    @field_validator("min_native_version")
    @classmethod
    def _clean_optional_version(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("版本号不能为空")
        return cleaned


class OtaReleaseNoteEntry(BaseModel):
    version: str = Field(..., min_length=1, max_length=32)
    notes: str = Field(default="", max_length=2000)
    mandatory: bool = False
    published_at: Optional[str] = Field(default=None, max_length=64)

    @field_validator("version")
    @classmethod
    def _clean_version(cls, value: str) -> str:
        cleaned = (value or "").strip()
        if not cleaned:
            raise ValueError("版本号不能为空")
        return cleaned

    @field_validator("notes")
    @classmethod
    def _clean_notes(cls, value: str) -> str:
        return (value or "").strip()


class AppReleaseConfig(BaseModel):
    ota: Optional[OtaBundleConfig] = None
    pending_ota: Optional[OtaBundleConfig] = None
    previous_ota: Optional[OtaBundleConfig] = None
    release_notes_history: Optional[list[OtaReleaseNoteEntry]] = None
    android: Optional[NativePlatformConfig] = None
    ios: Optional[NativePlatformConfig] = None


class AppUpdateCheckResponse(BaseModel):
    action: Literal["none", "ota_update", "native_update"] = "none"
    mandatory: bool = False
    ota: Optional[OtaBundleConfig] = None
    native: Optional[NativePlatformConfig] = None


class AppReleaseNotesResponse(BaseModel):
    min_version: str = MIN_PUBLIC_RELEASE_NOTE_VERSION
    current_version: Optional[str] = None
    items: list[OtaReleaseNoteEntry] = Field(default_factory=list)


class AppDownloadPlatformInfo(BaseModel):
    url: str
    latest_version: Optional[str] = None
    notes: str = ""
    channel: Literal["apk", "testflight", "appstore"]


class AppDownloadsResponse(BaseModel):
    android: AppDownloadPlatformInfo
    ios: AppDownloadPlatformInfo

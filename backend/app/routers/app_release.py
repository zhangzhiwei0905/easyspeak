"""Self-hosted mobile OTA bundle & native installer release endpoints."""
from datetime import datetime, timezone
import re
from typing import Literal, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response
from jose import jwt
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import get_db
from app.models.user import User
from app.routers.admin import verify_admin
from app.schemas.app_release import (
    AppDownloadPlatformInfo,
    AppDownloadsResponse,
    AppReleaseConfig,
    AppReleaseNotesResponse,
    AppUpdateCheckResponse,
    MIN_PUBLIC_RELEASE_NOTE_VERSION,
    OtaBundleConfig,
    OtaReleaseNoteEntry,
    PublishPendingOtaRequest,
)
from app.utils.client_platform import record_client_version
from app.utils.provider import get_setting, set_setting

APP_RELEASE_KEY = "app.mobile_release"
DEFAULT_ANDROID_APK_URL = "https://easyspeak.amazingzz.xyz/downloads/easyspeak-latest.apk"
DEFAULT_IOS_TESTFLIGHT_URL = "https://testflight.apple.com/join/Cn6PTJf7"
_SEMVER_CORE_RE = re.compile(r"^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?")

router = APIRouter()
admin_router = APIRouter()


def _parse_semver(version: str) -> tuple[int, int, int]:
    match = _SEMVER_CORE_RE.match((version or "").strip())
    if not match:
        return (0, 0, 0)
    return tuple(int(part or 0) for part in match.groups())  # type: ignore[return-value]


def _semver_lt(left: str, right: str) -> bool:
    return _parse_semver(left) < _parse_semver(right)


def _semver_gte(left: str, right: str) -> bool:
    return _parse_semver(left) >= _parse_semver(right)


def _build_release_notes_list(
    entries: Optional[list[OtaReleaseNoteEntry]],
    live_ota: Optional[OtaBundleConfig],
    drop_version: Optional[str] = None,
) -> list[OtaReleaseNoteEntry]:
    by_version: dict[str, OtaReleaseNoteEntry] = {}
    for item in entries or []:
        if drop_version and item.version == drop_version:
            continue
        cleaned_notes = (item.notes or "").strip()
        if not cleaned_notes or not _semver_gte(item.version, MIN_PUBLIC_RELEASE_NOTE_VERSION):
            continue
        by_version[item.version] = OtaReleaseNoteEntry(
            version=item.version,
            notes=cleaned_notes,
            mandatory=bool(item.mandatory),
            published_at=item.published_at,
        )

    if live_ota is not None:
        cleaned_live = (live_ota.notes or "").strip()
        if (
            cleaned_live
            and _semver_gte(live_ota.version, MIN_PUBLIC_RELEASE_NOTE_VERSION)
            and (not drop_version or live_ota.version != drop_version)
        ):
            by_version[live_ota.version] = OtaReleaseNoteEntry(
                version=live_ota.version,
                notes=cleaned_live,
                mandatory=bool(live_ota.mandatory),
                published_at=live_ota.published_at,
            )

    ordered = sorted(
        by_version.values(),
        key=lambda entry: (_parse_semver(entry.version), entry.published_at or ""),
        reverse=True,
    )
    return ordered[:50]


def _load_release_config(db: Session) -> AppReleaseConfig:
    raw = get_setting(db, APP_RELEASE_KEY)
    if not raw:
        return AppReleaseConfig()
    try:
        return AppReleaseConfig.model_validate_json(raw)
    except ValueError:
        return AppReleaseConfig()


def _optional_user_from_header(authorization: Optional[str], db: Session) -> Optional[User]:
    if not authorization:
        return None
    token = authorization.replace("Bearer ", "") if authorization.startswith("Bearer ") else authorization
    if not token:
        return None
    cfg = get_settings()
    try:
        payload = jwt.decode(token, cfg.JWT_SECRET_KEY, algorithms=[cfg.JWT_ALGORITHM])
        openid = payload.get("sub")
    except Exception:
        return None
    if not openid:
        return None
    return db.query(User).filter(User.openid == openid).first()


@router.get("/update-check", response_model=AppUpdateCheckResponse)
async def check_app_update(
    request: Request,
    response: Response,
    platform: Literal["ios", "android"] = Query(...),
    native_version: str = Query(..., min_length=1, max_length=32),
    native_build: int = Query(..., ge=0),
    bundle_version: Optional[str] = Query(default=None, max_length=32),
    authorization: Optional[str] = Header(None, alias="Authorization"),
    db: Session = Depends(get_db),
):
    """Decide whether mobile client should apply an OTA bundle or prompt native upgrade."""
    response.headers["Cache-Control"] = "no-store"
    auth_user = _optional_user_from_header(authorization, db)
    if auth_user is not None:
        record_client_version(
            db,
            auth_user,
            request,
            platform_override=platform,
            native_version=native_version,
            native_build=native_build,
            ota_version=bundle_version or request.headers.get("x-client-app-version") or native_version,
        )
    cfg = _load_release_config(db)
    native_cfg = cfg.android if platform == "android" else cfg.ios

    below_min_native = bool(
        native_cfg
        and (
            native_build < native_cfg.min_build
            or _semver_lt(native_version, native_cfg.min_version)
        )
    )
    if below_min_native and native_cfg is not None:
        return AppUpdateCheckResponse(
            action="native_update",
            mandatory=True,
            native=native_cfg,
        )

    has_newer_native = bool(
        native_cfg
        and (
            native_build < native_cfg.latest_build
            or _semver_lt(native_version, native_cfg.latest_version)
        )
    )

    if cfg.ota is not None:
        native_compatible = (
            native_build >= cfg.ota.min_native_build
            and not _semver_lt(native_version, cfg.ota.min_native_version)
        )
        effective_web = (bundle_version or "").strip() or native_version
        if native_compatible and _semver_lt(effective_web, cfg.ota.version):
            return AppUpdateCheckResponse(
                action="ota_update",
                mandatory=cfg.ota.mandatory,
                ota=cfg.ota,
                native=native_cfg if has_newer_native else None,
            )

    if has_newer_native and native_cfg is not None:
        return AppUpdateCheckResponse(
            action="native_update",
            mandatory=bool(native_cfg.force_update),
            native=native_cfg,
        )

    return AppUpdateCheckResponse(action="none")


@router.get("/release-notes", response_model=AppReleaseNotesResponse)
async def list_public_release_notes(
    response: Response,
    db: Session = Depends(get_db),
):
    """Return admin-authored OTA release notes starting from v0.27.7 (newest first)."""
    response.headers["Cache-Control"] = "no-store"
    cfg = _load_release_config(db)
    return AppReleaseNotesResponse(
        min_version=MIN_PUBLIC_RELEASE_NOTE_VERSION,
        current_version=cfg.ota.version if cfg.ota is not None else None,
        items=_build_release_notes_list(cfg.release_notes_history, cfg.ota),
    )


@router.get("/downloads", response_model=AppDownloadsResponse)
async def get_public_app_downloads(
    response: Response,
    db: Session = Depends(get_db),
):
    """Return public Android APK and iOS TestFlight/App Store download entries for Web promotion."""
    response.headers["Cache-Control"] = "no-store"
    cfg = _load_release_config(db)
    android_url = (cfg.android.url if cfg.android and cfg.android.url else "").strip() or DEFAULT_ANDROID_APK_URL
    ios_url = (cfg.ios.url if cfg.ios and cfg.ios.url else "").strip() or DEFAULT_IOS_TESTFLIGHT_URL
    ios_channel = "testflight" if "testflight" in ios_url.lower() else "appstore"
    return AppDownloadsResponse(
        android=AppDownloadPlatformInfo(
            url=android_url,
            latest_version=cfg.android.latest_version if cfg.android else None,
            notes=(cfg.android.notes if cfg.android else "") or "",
            channel="apk",
        ),
        ios=AppDownloadPlatformInfo(
            url=ios_url,
            latest_version=cfg.ios.latest_version if cfg.ios else None,
            notes=(cfg.ios.notes if cfg.ios else "") or "",
            channel=ios_channel,
        ),
    )


@admin_router.get("/app-release", response_model=AppReleaseConfig)
async def get_admin_app_release(
    response: Response,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    response.headers["Cache-Control"] = "no-store"
    return _load_release_config(db)


@admin_router.put("/app-release", response_model=AppReleaseConfig)
async def update_admin_app_release(
    payload: AppReleaseConfig,
    response: Response,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    response.headers["Cache-Control"] = "no-store"
    existing = _load_release_config(db)
    if payload.ota is not None and not payload.ota.published_at:
        payload.ota.published_at = datetime.now(timezone.utc).isoformat()
    base_history = (
        existing.release_notes_history
        if payload.release_notes_history is None
        else payload.release_notes_history
    )
    payload.release_notes_history = _build_release_notes_list(base_history, payload.ota)
    set_setting(db, APP_RELEASE_KEY, payload.model_dump_json())
    db.commit()
    return payload


@admin_router.post("/app-release/ota/publish", response_model=AppReleaseConfig)
async def publish_pending_ota(
    payload: PublishPendingOtaRequest,
    response: Response,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """管理员填写用户向更新日志后，将待发布 OTA 草稿正式上线。"""
    response.headers["Cache-Control"] = "no-store"
    cfg = _load_release_config(db)
    if cfg.pending_ota is None:
        raise HTTPException(status_code=409, detail="当前没有待发布的热更新草稿包")

    if cfg.ota is not None and cfg.ota.version != cfg.pending_ota.version:
        cfg.previous_ota = cfg.ota

    updates: dict = {
        "notes": payload.notes,
        "published_at": datetime.now(timezone.utc).isoformat(),
    }
    if payload.min_native_version is not None:
        updates["min_native_version"] = payload.min_native_version
    if payload.min_native_build is not None:
        updates["min_native_build"] = payload.min_native_build
    if payload.mandatory is not None:
        updates["mandatory"] = payload.mandatory

    cfg.ota = cfg.pending_ota.model_copy(update=updates)
    cfg.pending_ota = None
    cfg.release_notes_history = _build_release_notes_list(cfg.release_notes_history, cfg.ota)
    set_setting(db, APP_RELEASE_KEY, cfg.model_dump_json())
    db.commit()
    return cfg


@admin_router.delete("/app-release/ota/pending", response_model=AppReleaseConfig)
async def discard_pending_ota(
    response: Response,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """丢弃未发布的 OTA 草稿包，不影响当前线上生效版本。"""
    response.headers["Cache-Control"] = "no-store"
    cfg = _load_release_config(db)
    cfg.pending_ota = None
    set_setting(db, APP_RELEASE_KEY, cfg.model_dump_json())
    db.commit()
    return cfg


@admin_router.post("/app-release/ota/rollback", response_model=AppReleaseConfig)
async def rollback_ota_release(
    response: Response,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    """一键将线上热更新版本回退至上一已发布版本。"""
    response.headers["Cache-Control"] = "no-store"
    cfg = _load_release_config(db)
    if cfg.previous_ota is None:
        raise HTTPException(status_code=409, detail="没有可回滚的上一版热更新")

    rolled_back_version = cfg.ota.version if cfg.ota is not None else None
    cfg.ota = cfg.previous_ota
    cfg.previous_ota = None
    cfg.release_notes_history = _build_release_notes_list(
        cfg.release_notes_history,
        cfg.ota,
        drop_version=rolled_back_version,
    )
    set_setting(db, APP_RELEASE_KEY, cfg.model_dump_json())
    db.commit()
    return cfg

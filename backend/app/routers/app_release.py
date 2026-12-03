"""Self-hosted mobile OTA bundle & native installer release endpoints."""
from datetime import datetime, timezone
import re
from typing import Literal, Optional

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.orm import Session

from app.database import get_db
from app.routers.admin import verify_admin
from app.schemas.app_release import (
    AppReleaseConfig,
    AppUpdateCheckResponse,
)
from app.utils.provider import get_setting, set_setting

APP_RELEASE_KEY = "app.mobile_release"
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


def _load_release_config(db: Session) -> AppReleaseConfig:
    raw = get_setting(db, APP_RELEASE_KEY)
    if not raw:
        return AppReleaseConfig()
    try:
        return AppReleaseConfig.model_validate_json(raw)
    except ValueError:
        return AppReleaseConfig()


@router.get("/update-check", response_model=AppUpdateCheckResponse)
async def check_app_update(
    response: Response,
    platform: Literal["ios", "android"] = Query(...),
    native_version: str = Query(..., min_length=1, max_length=32),
    native_build: int = Query(..., ge=0),
    bundle_version: Optional[str] = Query(default=None, max_length=32),
    db: Session = Depends(get_db),
):
    """Decide whether mobile client should apply an OTA bundle or prompt native upgrade."""
    response.headers["Cache-Control"] = "no-store"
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


@admin_router.get("/app-release", response_model=AppReleaseConfig)
async def get_admin_app_release(
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    return _load_release_config(db)


@admin_router.put("/app-release", response_model=AppReleaseConfig)
async def update_admin_app_release(
    payload: AppReleaseConfig,
    db: Session = Depends(get_db),
    _: str = Depends(verify_admin),
):
    if payload.ota is not None and not payload.ota.published_at:
        payload.ota.published_at = datetime.now(timezone.utc).isoformat()
    set_setting(db, APP_RELEASE_KEY, payload.model_dump_json())
    db.commit()
    return payload

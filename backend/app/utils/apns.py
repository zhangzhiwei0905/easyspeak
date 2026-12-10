"""Direct Apple Push Notification service (APNs) HTTP/2 client using .p8 token auth."""
import base64
from dataclasses import dataclass
import hashlib
import json
import logging
from pathlib import Path
import threading
import time
from typing import Any, Optional

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature
import httpx

from app.config import get_settings

logger = logging.getLogger("easyspeak.apns")

APNS_PRODUCTION_HOST = "https://api.push.apple.com"
APNS_SANDBOX_HOST = "https://api.sandbox.push.apple.com"
JWT_TTL_SECONDS = 50 * 60
INVALID_TOKEN_REASONS = frozenset({"BadDeviceToken", "DeviceTokenNotForTopic", "Unregistered"})

_jwt_lock = threading.Lock()
_jwt_cache: dict[tuple[str, str, str], tuple[float, str]] = {}


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _resolve_private_key_pem() -> str:
    settings = get_settings()
    inline = (getattr(settings, "APNS_PRIVATE_KEY", "") or "").strip()
    if inline:
        if len(inline) >= 2 and inline[0] == inline[-1] and inline[0] in ("'", '"'):
            inline = inline[1:-1].strip()
        return inline.replace("\\n", "\n")
    raw_path = (getattr(settings, "APNS_PRIVATE_KEY_PATH", "") or "").strip()
    if raw_path:
        path = Path(raw_path).expanduser()
        if path.is_file():
            return path.read_text(encoding="utf-8").strip()
    return ""


def is_apns_configured() -> bool:
    """Return True when Key ID, Team ID, Bundle ID, and a readable .p8 key are available."""
    settings = get_settings()
    key_id = (getattr(settings, "APNS_KEY_ID", "") or "").strip()
    team_id = (getattr(settings, "APNS_TEAM_ID", "") or "").strip()
    bundle_id = (getattr(settings, "APNS_BUNDLE_ID", "") or "").strip()
    if not (key_id and team_id and bundle_id):
        return False
    return bool(_resolve_private_key_pem())


def clear_jwt_cache() -> None:
    """Clear the cached APNs ES256 JWT (used on ExpiredProviderToken or in tests)."""
    with _jwt_lock:
        _jwt_cache.clear()


def build_apns_jwt(
    key_id: str,
    team_id: str,
    private_key_pem: str,
    *,
    now: Optional[float] = None,
) -> str:
    """Create a provider authentication JWT signed with ES256 (.p8 EC private key)."""
    issued_at = int(now if now is not None else time.time())
    header = {"alg": "ES256", "kid": key_id}
    claims = {"iss": team_id, "iat": issued_at}
    signing_input = (
        f"{_b64url(json.dumps(header, separators=(',', ':')).encode('utf-8'))}."
        f"{_b64url(json.dumps(claims, separators=(',', ':')).encode('utf-8'))}"
    )

    private_key = serialization.load_pem_private_key(
        private_key_pem.encode("utf-8"),
        password=None,
    )
    if not isinstance(private_key, ec.EllipticCurvePrivateKey):
        raise ValueError("APNs private key must be an EC private key (.p8)")

    der_sig = private_key.sign(signing_input.encode("ascii"), ec.ECDSA(hashes.SHA256()))
    r, s = decode_dss_signature(der_sig)
    raw_sig = r.to_bytes(32, "big") + s.to_bytes(32, "big")
    return f"{signing_input}.{_b64url(raw_sig)}"


def _get_cached_jwt(key_id: str, team_id: str, private_key_pem: str) -> str:
    pem_hash = hashlib.sha256(private_key_pem.encode("utf-8")).hexdigest()[:12]
    cache_key = (key_id, team_id, pem_hash)
    now = time.time()
    with _jwt_lock:
        entry = _jwt_cache.get(cache_key)
        if entry and now - entry[0] < JWT_TTL_SECONDS:
            return entry[1]
        token = build_apns_jwt(key_id, team_id, private_key_pem, now=now)
        _jwt_cache[cache_key] = (now, token)
        return token


@dataclass
class ApnsSendResult:
    ok: bool
    status_code: int
    apns_id: Optional[str]
    reason: Optional[str]
    invalid_token: bool
    environment: str


def send_apns_notification(
    device_token: str,
    *,
    title: str,
    body: str,
    route: str = "/",
    kind: str = "daily_checkin",
    apns_env: Optional[str] = None,
    badge: Optional[int] = None,
    collapse_id: Optional[str] = None,
    extra: Optional[dict[str, Any]] = None,
) -> ApnsSendResult:
    """Send one alert notification to an iOS device token directly via APNs HTTP/2."""
    settings = get_settings()
    env = (
        apns_env
        if apns_env in ("production", "sandbox")
        else ("sandbox" if getattr(settings, "APNS_USE_SANDBOX", False) else "production")
    )
    if not is_apns_configured():
        return ApnsSendResult(
            ok=False,
            status_code=0,
            apns_id=None,
            reason="apns_not_configured",
            invalid_token=False,
            environment=env,
        )

    key_id = settings.APNS_KEY_ID.strip()
    team_id = settings.APNS_TEAM_ID.strip()
    bundle_id = settings.APNS_BUNDLE_ID.strip()
    private_key_pem = _resolve_private_key_pem()

    aps: dict[str, Any] = {
        "alert": {"title": title, "body": body},
        "sound": "default",
    }
    if badge is not None:
        aps["badge"] = badge
    payload: dict[str, Any] = {
        "aps": aps,
        "route": route,
        "kind": kind,
    }
    if extra:
        payload.update(extra)

    host = APNS_SANDBOX_HOST if env == "sandbox" else APNS_PRODUCTION_HOST
    url = f"{host}/3/device/{device_token.strip().lower()}"

    for attempt in range(2):
        try:
            bearer = _get_cached_jwt(key_id, team_id, private_key_pem)
            headers = {
                "authorization": f"bearer {bearer}",
                "apns-topic": bundle_id,
                "apns-push-type": "alert",
                "apns-priority": "10",
            }
            if collapse_id:
                headers["apns-collapse-id"] = collapse_id[:64]

            with httpx.Client(http2=True, timeout=10.0) as client:
                resp = client.post(url, json=payload, headers=headers)
        except Exception as exc:
            logger.warning("APNs request failed env=%s token_prefix=%s err=%s", env, device_token[:8], exc)
            return ApnsSendResult(
                ok=False,
                status_code=0,
                apns_id=None,
                reason=str(exc)[:120],
                invalid_token=False,
                environment=env,
            )

        apns_id = resp.headers.get("apns-id")
        if resp.status_code == 200:
            return ApnsSendResult(
                ok=True,
                status_code=200,
                apns_id=apns_id,
                reason=None,
                invalid_token=False,
                environment=env,
            )

        reason: Optional[str] = None
        try:
            reason = str(resp.json().get("reason") or "") or None
        except Exception:
            reason = (resp.text or "").strip()[:120] or None

        if resp.status_code == 403 and reason == "ExpiredProviderToken" and attempt == 0:
            clear_jwt_cache()
            continue

        invalid_token = resp.status_code == 410 or (
            resp.status_code == 400 and reason in INVALID_TOKEN_REASONS
        )
        logger.warning(
            "APNs rejected notification status=%s reason=%s invalid_token=%s env=%s token_prefix=%s",
            resp.status_code,
            reason,
            invalid_token,
            env,
            device_token[:8],
        )
        return ApnsSendResult(
            ok=False,
            status_code=resp.status_code,
            apns_id=apns_id,
            reason=reason,
            invalid_token=invalid_token,
            environment=env,
        )

    return ApnsSendResult(
        ok=False,
        status_code=403,
        apns_id=None,
        reason="ExpiredProviderToken",
        invalid_token=False,
        environment=env,
    )

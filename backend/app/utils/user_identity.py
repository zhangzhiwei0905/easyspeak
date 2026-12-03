"""Stable account identity snapshots shared by admin and diagnostics."""
from dataclasses import dataclass
import re
from typing import Optional

PHONE_RE = r"^1[3-9]\d{9}$"
EMAIL_RE = r"^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$"


def mask_openid(openid: str) -> str:
    """Mask a phone-backed account while leaving non-phone identifiers usable."""
    if openid.startswith("sms:") and len(openid) >= 12:
        return f"{openid[:7]}****{openid[-4:]}"
    return openid


def mask_email(email: Optional[str]) -> Optional[str]:
    """Mask an email address as `al***@example.com`."""
    raw = (email or "").strip()
    if not raw or "@" not in raw:
        return raw or None
    local, domain = raw.split("@", 1)
    if len(local) <= 1:
        masked_local = "*"
    elif len(local) == 2:
        masked_local = f"{local[0]}*"
    else:
        masked_local = f"{local[:2]}***"
    return f"{masked_local}@{domain}"


@dataclass(frozen=True)
class UserIdentitySnapshot:
    user_id: Optional[str]
    authenticated: bool
    account_type: str
    account_label: str
    phone: Optional[str]
    email: Optional[str] = None


def identity_from_openid(openid: Optional[str], email: Optional[str] = None) -> UserIdentitySnapshot:
    if not openid:
        return UserIdentitySnapshot(None, False, "anonymous", "未登录", None, None)
    if openid.startswith("sms:"):
        phone = openid[4:] or None
        return UserIdentitySnapshot(openid, True, "sms", mask_openid(openid), phone, email)
    if openid.startswith("email:"):
        label = mask_email(email) or openid
        return UserIdentitySnapshot(openid, True, "email", label, None, email)
    if openid.startswith("web_"):
        return UserIdentitySnapshot(openid, True, "web", openid, None, email)
    if openid.startswith("dev_"):
        return UserIdentitySnapshot(openid, True, "wechat", mask_openid(openid), None, email)
    return UserIdentitySnapshot(openid, True, "wechat", mask_openid(openid), None, email)


def identity_from_preauth_phone(phone: Optional[str]) -> UserIdentitySnapshot:
    value = (phone or "").strip()
    if not re.fullmatch(PHONE_RE, value):
        return UserIdentitySnapshot(None, False, "anonymous", "未登录", None)
    return UserIdentitySnapshot(
        None,
        False,
        "sms",
        f"sms:{value[:3]}****{value[-4:]}",
        None,
    )


def identity_from_preauth_email(email: Optional[str]) -> UserIdentitySnapshot:
    value = (email or "").strip().lower()
    if not re.fullmatch(EMAIL_RE, value):
        return UserIdentitySnapshot(None, False, "anonymous", "未登录", None)
    return UserIdentitySnapshot(
        None,
        False,
        "email",
        mask_email(value) or "邮箱用户",
        None,
    )


def admin_user_identity(openid: str, email: Optional[str] = None) -> dict:
    """Backward-compatible mapping used by the admin user records response."""
    snapshot = identity_from_openid(openid, email=email)
    return {
        "phone": snapshot.phone,
        "email": snapshot.email,
        "account_type": snapshot.account_type,
        "account_label": snapshot.account_label,
    }

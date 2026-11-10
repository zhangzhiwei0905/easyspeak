"""Stable account identity snapshots shared by admin and diagnostics."""
from dataclasses import dataclass
from typing import Optional

PHONE_RE = r"^1[3-9]\d{9}$"


def mask_openid(openid: str) -> str:
    """Mask a phone-backed account while leaving non-phone identifiers usable."""
    if openid.startswith("sms:") and len(openid) >= 12:
        return f"{openid[:7]}****{openid[-4:]}"
    return openid


@dataclass(frozen=True)
class UserIdentitySnapshot:
    user_id: Optional[str]
    authenticated: bool
    account_type: str
    account_label: str
    phone: Optional[str]


def identity_from_openid(openid: Optional[str]) -> UserIdentitySnapshot:
    if not openid:
        return UserIdentitySnapshot(None, False, "anonymous", "未登录", None)
    if openid.startswith("sms:"):
        phone = openid[4:] or None
        return UserIdentitySnapshot(openid, True, "sms", mask_openid(openid), phone)
    if openid.startswith("web_"):
        return UserIdentitySnapshot(openid, True, "web", openid, None)
    if openid.startswith("dev_"):
        return UserIdentitySnapshot(openid, True, "wechat", mask_openid(openid), None)
    return UserIdentitySnapshot(openid, True, "wechat", mask_openid(openid), None)


def identity_from_preauth_phone(phone: Optional[str]) -> UserIdentitySnapshot:
    import re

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


def admin_user_identity(openid: str) -> dict:
    """Backward-compatible mapping used by the admin user records response."""
    snapshot = identity_from_openid(openid)
    return {
        "phone": snapshot.phone,
        "account_type": snapshot.account_type,
        "account_label": snapshot.account_label,
    }
